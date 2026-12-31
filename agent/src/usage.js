/**
 * CLI usage text, kept apart from dispatcher code so help output is easy to
 * read and edit.
 */

export const USAGE = `Held: hold it until it matters.

Usage:
  held send-later --date <iso> --subject <text> --body <text|-> [--to <email>] [--file <path>]...
  held settle --date <iso> --subject <text> --body <text|-> --file <proof> [--to <email>]
  held remember [--title <text>] [--body <text|->] [--file <path>]... [--audio <path>]
  held ask <question> [--top-k <1-10>] [--voice <out.mp3>]
  held forget <memory-id>
  held open <id>
  held edit <id> --date <iso>
  held cancel <id>
  held export [--out <path>]
  held tick
  held list
  held demo
  held help

Environment:
  Required: HELD_BOX_CONN, HELD_RESEND_CONN, HELD_PINECONE_CONN,
            HELD_FROM_EMAIL, HELD_TO_EMAIL
  Optional: HELD_DEEPGRAM_CONN, HELD_PINECONE_INDEX, HELD_DATA_DIR,
            HELD_GATEWAY_BASE, HELD_DEEPGRAM_LISTEN_MODEL, HELD_DEEPGRAM_VOICE_MODEL
Use "-" as the --body value to read the text from stdin.`;
