import { INBOX_PATH } from '../lib/record-url';
import { BODY_LIMIT, plainText } from './notification-events';
import type { NotificationEvent } from './notification-events';

/*
 * The Web Push payload: a Declarative Web
 * Push message, which iOS shows and opens without the service worker, and
 * which the service worker's `push` handler parses for other browsers.
 */

/** The notification a push shows. `navigate` is absolute, as the format requires. */
export type PushNotification = {
  title: string;
  body: string;
  navigate: string;
  tag: string;
  lang: 'en';
  dir: 'ltr';
};

/** One push's JSON. `app_badge` is the badge count; a test push and a briefs push have none. */
export type PushPayload = {
  web_push: 8030;
  notification: PushNotification;
  app_badge?: number;
};

/** The magic number that marks a push as declarative. */
const DECLARATIVE = 8030;

function notification(
  fields: Pick<PushNotification, 'body' | 'tag' | 'title'>,
  path: string,
  consoleUrl: string,
): PushNotification {
  return { ...fields, dir: 'ltr', lang: 'en', navigate: new URL(path, consoleUrl).href };
}

/**
 * A device keeps one notification per tag, so the tag names the record and a
 * heavier entry replaces the lighter one's notification. A stopped delivery and
 * that delivery's decisions bundle share a subject, so a bundle's tag says so.
 */
const tagOf = ({ kind, subject }: NotificationEvent): string =>
  kind === 'decisions' || kind === 'decisions_milestone' ? `decisions:${subject}` : subject;

/** The payload of a notification event: it opens the event's target on the console. */
export function eventPayload(event: NotificationEvent, consoleUrl: string): PushPayload {
  return {
    app_badge: event.badge_count,
    notification: notification(
      { body: event.body, tag: tagOf(event), title: event.title },
      event.target,
      consoleUrl,
    ),
    web_push: DECLARATIVE,
  };
}

const PROJECT_LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });

/**
 * The payload of a morning pass's briefs push: how many projects have a new brief, their keys, and the inbox.
 * It carries no count, so it leaves the badge as it is.
 */
export function briefsPayload(projects: readonly string[], consoleUrl: string): PushPayload {
  const count = projects.length;
  const title =
    count === 1 ? '1 project has a new brief' : `${String(count)} projects have a new brief`;
  return {
    notification: notification(
      {
        body: plainText(PROJECT_LIST.format(projects), BODY_LIMIT),
        tag: `briefs:${INBOX_PATH}`,
        title,
      },
      INBOX_PATH,
      consoleUrl,
    ),
    web_push: DECLARATIVE,
  };
}

/** The payload of a test push: it opens the console, and sets no badge. */
export function testPayload(consoleUrl: string): PushPayload {
  return {
    notification: notification(
      { body: 'Notifications reach this device.', tag: 'test', title: 'Mimir test notification' },
      '/',
      consoleUrl,
    ),
    web_push: DECLARATIVE,
  };
}
