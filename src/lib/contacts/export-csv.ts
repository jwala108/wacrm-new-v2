/**
 * One CSV line, every field quoted. Text a customer could have typed must
 * not run as a formula when the file is opened in a spreadsheet.
 */
export function csvLine(values: (string | null | undefined)[]): string {
  return (
    values
      .map((value) => {
        const text = value ?? ''
        const safe = /^[=+\-@\t\r]/.test(text) && !/^\+\d+$/.test(text) ? `'${text}` : text
        return `"${safe.replace(/"/g, '""')}"`
      })
      .join(',') + '\r\n'
  )
}
