import type { Engine } from '@mimir/contract';
import { getRequest } from '@tanstack/react-start/server';

import type { AgentConsole } from '../../server/agent-console-states';
import type { ConsoleGrantStore } from '../../server/console-grants';
import type { DeviceTokens } from '../../server/devices';
import type { InboxPageRow } from '../../server/inbox-page';
import { resolveKindSettings } from '../../server/kind-settings';
import type { KindSettingChange, ResolvedKindSetting } from '../../server/kind-settings';
import type { PushChannel } from '../../server/push-channel';
import { hostRuntime } from '../../server/runtime';
import type { T3Adapter } from '../../server/t3';
import type { WireDoctorFacet } from '../doctor-facet';

/**
 * The host's shared Engine, for server-function handlers only. It is typed as the `Engine`
 * interface, not `LocalEngine`, so a
 * handler can reach Engine methods and nothing beneath them: no store and no
 * core function. It is the operator's view: a write made through it
 * is marked as the operator's. Tests never reach it; they mock the server-function module by
 * function (see test/setup.ts).
 */
export async function engine(): Promise<Engine> {
  return (await hostRuntime()).engine;
}

/**
 * The host's record-health facet (MMR-185), optionally scoped to one project:
 * the `mimir doctor` findings. Doctor is a host concern,
 * not an Engine method, so this is the one other thing a handler
 * may ask the runtime for, and it answers the facet alone.
 */
export async function recordHealth(project: string | undefined): Promise<WireDoctorFacet> {
  return (await hostRuntime()).doctor(project);
}

/** The console's inbox rows: a host rule over the inbox and the kind settings, not an Engine method. */
export async function inboxPage(): Promise<InboxPageRow[]> {
  return (await hostRuntime()).inboxPage();
}

/** The inbox kind settings as the host reads them now, over the rows `mimir-host kinds` also writes. */
export async function kindSettings(): Promise<ResolvedKindSetting[]> {
  return resolveKindSettings((await hostRuntime()).kindSettings);
}

/** Store one setting of one kind, for the whole host. */
export async function setKindSetting({ kind, name, value }: KindSettingChange): Promise<void> {
  await (await hostRuntime()).kindSettings.set(kind, name, value);
}

/**
 * The host's device-token store, narrowed to what the console's device pages
 * use (MMR-585): list, check, decide, and revoke. Like {@link recordHealth}, a
 * host concern beside the Engine, not an Engine method.
 */
export async function deviceTokens(): Promise<DeviceTokens> {
  return (await hostRuntime()).tokens;
}

/**
 * The host's access-grant store, narrowed to what the Access grants page uses:
 * list, create, and revoke. Like {@link deviceTokens}, a host concern beside
 * the Engine.
 */
export async function accessGrantStore(): Promise<ConsoleGrantStore> {
  return (await hostRuntime()).accessGrants;
}

/** The host's log line sink, so a console function's events reach the same log as the adapters'. */
export async function hostLog(): Promise<(line: string) => void> {
  return (await hostRuntime()).log;
}

/**
 * The T3 Code adapter: Connect, status, and the launch catalog.
 * Like {@link deviceTokens}, a host concern beside the Engine; its credential
 * stays in the host-secret store and never crosses to the browser.
 */
export async function t3Integration(): Promise<T3Adapter> {
  return (await hostRuntime()).t3;
}

/**
 * The Web Push channel's console operations: status,
 * subscribe, the device list, a test push, unsubscribe, and the key reset.
 * Like {@link t3Integration}, a host concern beside the Engine; its VAPID key
 * stays in the host-secret store and never crosses to the browser.
 */
export async function pushNotifications(): Promise<PushChannel> {
  return (await hostRuntime()).push;
}

/**
 * The agent runtime's console surface: the task card's
 * read, the running run for Now, and Groom with agent. Like
 * {@link t3Integration}, a host concern beside the Engine; the token and the
 * runs table stay on the host.
 */
export async function agentConsole(): Promise<AgentConsole> {
  return (await hostRuntime()).agentConsole;
}

/**
 * The origin of the request a server function is answering. Connect and the
 * status read need it when `MIMIR_URL` is unset: only a loopback origin can
 * receive T3's redirect then.
 */
export function requestOrigin(): string {
  return new URL(getRequest().url).origin;
}

/**
 * The `Origin` header of the request a server function is answering, or null
 * without one. Subscribe compares it, not the request URL, which is `http:`
 * behind a proxy that ends TLS.
 */
export function requestOriginHeader(): string | null {
  return getRequest().headers.get('origin');
}
