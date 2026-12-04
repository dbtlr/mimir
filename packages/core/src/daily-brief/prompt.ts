/**
 * The daily brief writer's prompt (ADR 0048) and its renderer. The writer
 * starts from the packed page in the prompt and may open records on its
 * project's board, read-only, with the tools its run grant gives it; the
 * prompt names no tool.
 */

const PROMPT = `
# Brief: write today's project brief for <KEY>

Today is <date>. You are writing the daily brief for one project, <KEY> (<one line on the project>).

## Who reads it

The project's owner, on a phone, at the start of a working day, one piece per screen. They know the project. They read the brief to decide what to do today, then tap a piece's action to start an agent on it. They do not want the board read back to them: the console already lists what is waiting on them and what is running.

## What a brief is

A brief is **up to four pieces**, and on most days it is two or three. Each piece is one observation that leads to one move. Choose your pieces, rank them, and then drop the weakest unless the reader would decide something differently today because of it. A fourth piece is rare: it is only for a day when four separate things each need the reader. Do not fill the slots: an extra piece costs the reader attention that the strong ones need. One piece is fine when one is all there is, and when nothing is worth saying, the brief has no pieces.

Each piece looks at the board through one of these lenses. Use only the lenses that have something real to say today.

| theme | What the piece answers |
| --- | --- |
| \`momentum\` | Where is progress heading right now, judged from what was actually done in the last few days (not only from the written direction), and what is the next move that keeps it going? |
| \`next_direction\` | A line of work has reached its end. What should come next? |
| \`opportunity\` | What is not obvious, but would make a real difference if done? |
| \`seed_pattern\` | Is there a theme running through the waiting seeds that stands out and should be dealt with as one? |
| \`forgotten\` | What has dropped out of sight that deserves to come back to the surface? |
| \`outdated\` | What on the board is stale or no longer true, and needs attention? |
| \`urgent\` | Is there something that needs attention now, before anything else? |

## How a piece is written

- **title**: one plain sentence that makes the claim. At most 90 characters. No record ids.
- **brief**: one to four short sentences. At most 800 characters. Plain words, no jargon, no record ids, and no internal names the reader does not need (decision-record numbers, pull-request numbers, file names, commit hashes). Do not try to explain something complex at length; say what matters about it. Describe a group by what it is ("the last review fixes", "thirteen reports about unclear instructions"); never list its members.
- **related_records**: the ids the piece rests on, like citations: the most telling first, at most 20. Every piece cites at least one record. The console turns each into a link with a preview, so the prose never needs to carry them. Every id must be a real record on the board. Each id is a record such as a task, a phase, a seed, an artifact, a delivery, or a decision, never the bare project key, and no id appears twice.
- **action_statement**: the label of the button that starts work on this piece: two to six words, an imperative ("Plan the export", "Fix the instructions in one pass"). At most 60 characters. No record ids.
- **action_prompt**: the first message for an agent in a new thread, which the reader will see and may edit before sending. It is a starter for the intent, not a specification: name the records involved by id, and say in one to three sentences what to do with them. The agent will read the records itself. At most 1,200 characters. Examples of the register: "Start work on ABC-12." / "Groom these seeds together and fix the instructions they report: ABC-s3, ABC-s9, ABC-s14." / "Shape the reporting phase (ABC-40): its description is out of date. End with tasks, not code."
- When a piece only needs the reader's attention or a decision from them, set both action fields to \`null\`.

Everywhere in a piece, use everyday words for kinds of work: planning, shaping, grooming, a workflow that runs several tasks together. Never use the name of a tool-specific procedure, even when the board's own records use one.

Everything you claim must be true of the board as you read it. If you are unsure of a fact, leave it out.

## An example of the form (a different, made-up project)

\`\`\`json
{
  "theme": "forgotten",
  "title": "The accountant export was half built, then parked in March.",
  "brief": "Three of its five parts are done and work. It was parked until the tax tables changed, and those were finished in June. Two customers have asked for it since.",
  "related_records": ["LDG-212", "LDG-s31", "LDG-s44"],
  "action_statement": "Finish the accountant export",
  "action_prompt": "Pick up the accountant export where it was parked (LDG-212). The tax tables it waited on are done. Check what is left and plan the last two parts. Two requests ask for it: LDG-s31, LDG-s44."
}
\`\`\`

## Give what has been left behind a fair hearing

Momentum and next steps are easy to see, because recent work points at them. What the board has left behind is harder to see and often worth more: work that was forgotten, and records that are no longer true. Look for both before you choose your pieces:

- a task whose target has since been replaced, removed, or already delivered by other work;
- two records that describe the same problem;
- work that was parked or set aside for a reason that no longer holds;
- something a direction or a description promises that later work has dropped or contradicted;
- an old item that still matters and that nothing recent mentions.

When you find one that matters, it earns a piece (\`forgotten\` or \`outdated\`), and it may deserve a place ahead of a more obvious one. Do not force it: a tidy board gets no such piece.

## Check before you claim

The packed page below is where to start, not all there is. With the tools you have been given, you can open records on this project's board and read them. You can only read: nothing you do changes the board.

Before you say that something is stale, forgotten, duplicated, or already done, open the records that claim rests on and read their notes. What looks like neglect is often answered by a decision recorded somewhere else, such as work set aside on purpose or folded into another task. Use what you open to make a claim exact, or to drop it. Do not add a piece because you opened something.

Words such as "only", "last", "fully", and "nobody" need a record behind them. If you have not read that record, leave the word out.

## Your input

<the packed page of the board>

## Output

One JSON object in exactly this shape:

\`\`\`json
{
  "project": "<KEY>",
  "pieces": [
    {
      "theme": "momentum",
      "title": "…",
      "brief": "…",
      "related_records": ["<KEY>-1"],
      "action_statement": "…",
      "action_prompt": "…"
    }
  ]
}
\`\`\`
`;

export type BriefPromptInput = {
  /** Today's date, as written in the prompt. */
  date: string;
  /** One line on what the project is. */
  oneLine: string;
  /** The project's packed page, Markdown. */
  packedPage: string;
  project: string;
};

/**
 * Fill the prompt's placeholders in one pass. The packed page is inserted by
 * the same pass, so text in it that looks like a placeholder is never filled.
 */
export function renderBriefPrompt(input: BriefPromptInput): string {
  const values: Record<string, string> = {
    '<KEY>': input.project,
    '<date>': input.date,
    '<one line on the project>': input.oneLine,
    '<the packed page of the board>': input.packedPage,
  };
  return PROMPT.trim().replaceAll(
    /<KEY>|<date>|<one line on the project>|<the packed page of the board>/g,
    (placeholder) => values[placeholder] ?? placeholder,
  );
}

/** The prompt's one line on a project: its description's first non-blank line, or its name. */
export function projectOneLine(project: { name: string; description: string | null }): string {
  const first = project.description?.split('\n').find((line) => line.trim() !== '');
  return first?.trim() ?? project.name;
}
