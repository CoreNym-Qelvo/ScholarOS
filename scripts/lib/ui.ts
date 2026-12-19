import { SetupError, errorMessage } from "./errors";

const STEP_COLUMN = 48;

export class ConsoleSteps {
  readonly total: number;
  private pendingLine: string | null = null;
  private pendingNumber = 0;

  constructor(total: number) {
    this.total = total;
  }

  /** Print a step label and leave the cursor on the line for the ✓/✗ result. */
  begin(number: number, label: string) {
    this.pendingLine = `[${number}/${this.total}] ${label}`;
    this.pendingNumber = number;
    process.stdout.write(this.pendingLine.padEnd(STEP_COLUMN) + " ");
  }

  finish(ok: boolean, detail: string) {
    if (this.pendingLine === null) {
      this.complete(ok, detail);
      return;
    }
    process.stdout.write(`${ok ? "✓" : "✗"} ${detail}\n`);
    this.pendingLine = null;
  }

  failPending(detail = "Failed") {
    if (this.pendingLine !== null) this.finish(false, detail);
  }

  /** Print a complete step line without leaving a pending column. */
  complete(ok: boolean, detail: string, number?: number) {
    const numberText = number === undefined ? " " : String(number);
    process.stdout.write(`[${numberText}/${this.total}] ${detail.startsWith("✓") || detail.startsWith("✗") ? detail : `${ok ? "✓" : "✗"} ${detail}`}\n`);
  }

  /** Add an indented note after a completed step. */
  note(text: string) {
    process.stdout.write(`      ${text}\n`);
  }

  section(title: string) {
    process.stdout.write(`\n${title}\n`);
  }
}

export function printBanner(title: string) {
  process.stdout.write(`\n${title}\n\n`);
}

export function printFatal(error: unknown, options: { debug?: boolean } = {}) {
  const setup = error instanceof SetupError ? error : null;
  const message = errorMessage(error);
  process.stderr.write(`\n✗ ${message}\n`);
  if (setup?.detail) {
    process.stderr.write(`\n${setup.detail}\n`);
  }
  const hints = setup?.hints ?? [];
  if (hints.length > 0) {
    process.stderr.write("\nHow to fix:\n");
    for (const hint of hints) process.stderr.write(`  • ${hint}\n`);
  }
  if (options.debug && error instanceof Error && error.stack) {
    process.stderr.write(`\n${error.stack}\n`);
  }
}

export function printDoneSummary(lines: string[]) {
  process.stdout.write(`\n${lines.join("\n")}\n\n`);
}
