// The report-file permit loaders (Bloomington, Moorhead, Rochester) never let a report read late replace a permit a
// newer report wrote; without a date on either side the later load wins.
export const notNewerThan = (asOf: string) => `(${asOf} IS NULL OR permits.source_as_of IS NULL OR permits.source_as_of <= ${asOf})`;
