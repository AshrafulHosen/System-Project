type DatabaseError = { code?: string } | null;

export function isMissingDatabaseFeature(error: DatabaseError): boolean {
  return !!error?.code && ["42703", "42P01", "42883", "PGRST202", "PGRST204", "PGRST205"].includes(error.code);
}

export function textSearchFilter(phrase: string, columns: string[], skillColumn: string): string {
  const escaped = phrase.replace(/[\\%_]/g, "\\$&");
  const pattern = JSON.stringify(`%${escaped}%`);
  const skill = JSON.stringify(`{${JSON.stringify(phrase)}}`);
  return [...columns.map((column) => `${column}.ilike.${pattern}`), `${skillColumn}.cs.${skill}`].join(",");
}

export async function readAllRows<Row>(
  fetchPage: (start: number, end: number) => PromiseLike<{ data: Row[] | null; error: unknown }>,
): Promise<Row[]> {
  const pageSize = 100;
  const rows: Row[] = [];
  for (let start = 0; ; start += pageSize) {
    const { data, error } = await fetchPage(start, start + pageSize - 1);
    if (error) throw error;
    if (!data?.length) return rows;
    rows.push(...data);
    if (data.length < pageSize) return rows;
  }
}
