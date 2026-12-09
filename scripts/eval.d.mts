export interface EvalExpect {
  error?: boolean;
  min_results?: number;
  contains?: string[];
  notes?: string;
}

export interface EvalQuestion {
  id: string;
  question: string;
  tool: string;
  args?: Record<string, unknown>;
  key?: boolean;
  expect?: EvalExpect;
  kind: string;
}

export interface EvalChecks {
  error: boolean;
  min_results: boolean;
  contains: boolean;
}

export interface EvalRecord {
  id: string;
  tool: string;
  kind: string;
  question: string;
  args: Record<string, unknown>;
  pass: boolean;
  checks: EvalChecks;
  missing?: string[];
  isError: boolean;
  count: number | null;
  duration_ms: number;
  answer: string;
  truncated?: true;
  answer_length?: number;
}

export interface EvalTally {
  total: number;
  passed: number;
  failed: number;
}

export const ANSWER_LIMIT: number;

export function evalUrl(mcpUrl: string | undefined): URL;

export function resolveArgs(args: Record<string, unknown> | undefined, answers: Map<string, string>): Record<string, unknown>;

export function countRecords(text: string, isError: boolean): number | null;

export function runChecks(
  expect: EvalExpect,
  answer: { isError: boolean; count: number | null; text: string },
): { checks: EvalChecks; missing: string[]; pass: boolean };

export function answerText(result: { content?: { type: string; text?: string }[] }): string;

export function caseRecord(
  question: EvalQuestion,
  answer: { args: Record<string, unknown>; isError: boolean; text: string; durationMs: number },
): EvalRecord;

export function summarize(
  records: EvalRecord[],
  target: string,
  date: string,
): {
  target: string;
  date: string;
  total: number;
  passed: number;
  failed: number;
  by_tool: Record<string, EvalTally>;
  by_kind: Record<string, EvalTally>;
};

export function scrub(text: string, key: string | undefined): string;
