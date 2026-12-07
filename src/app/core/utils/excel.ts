/**
 * Exporta tablas a un archivo de Excel (.xlsx) listo para abrir: encabezado con formato, filtros,
 * fila de encabezado fija, columnas con ancho ajustado y valores en pesos con formato de moneda.
 * La libreria (exceljs) se carga solo al exportar, para no hacer mas pesada la carga inicial de la app.
 */
export type ExcelCell = string | number | null | undefined;

export type ExcelOptions = {
  /** Nombre de la hoja (maximo 31 caracteres). */
  sheetName?: string;
  /** Fila (desde 1) que tiene los encabezados de la tabla; por defecto la primera. */
  headerRow?: number;
  /** Encabezados cuyas columnas son valores en pesos. */
  moneyColumns?: string[];
  /** Filas de resumen antes del encabezado: sus numeros tambien se muestran como pesos. */
  moneyAbove?: boolean;
};

const MONEY_FORMAT = '"$"#,##0;[Red]-"$"#,##0';

export async function downloadExcel(filename: string, rows: ExcelCell[][], options: ExcelOptions = {}) {
  const { Workbook } = await import('exceljs');
  const workbook = new Workbook();
  workbook.creator = 'SP Parqueaderos';
  workbook.created = new Date();
  const sheet = workbook.addWorksheet(sanitizeSheetName(options.sheetName || 'Reporte'));

  const headerIndex = options.headerRow ?? 1;
  const header = (rows[headerIndex - 1] || []).map(cell => String(cell ?? ''));
  const money = new Set(options.moneyColumns || []);
  const moneyCols = new Set(header.map((title, i) => money.has(title) ? i + 1 : 0).filter(Boolean));

  rows.forEach(values => sheet.addRow(values.map(value => value === undefined || value === null ? '' : value)));

  sheet.eachRow((row, number) => {
    if (number === headerIndex) {
      row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      row.alignment = { vertical: 'middle' };
      row.height = 20;
      row.eachCell(cell => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDC2626' } };
        cell.border = { bottom: { style: 'thin', color: { argb: 'FF991B1B' } } };
      });
      return;
    }
    row.eachCell(cell => {
      if (typeof cell.value !== 'number') return;
      const isMoney = number > headerIndex ? moneyCols.has(Number(cell.col)) : !!options.moneyAbove;
      if (isMoney) cell.numFmt = MONEY_FORMAT;
    });
    // Filas de resumen antes de la tabla: la primera celda es una etiqueta.
    if (number < headerIndex) row.getCell(1).font = { bold: true };
  });

  if (header.length) {
    sheet.autoFilter = { from: { row: headerIndex, column: 1 }, to: { row: Math.max(headerIndex, rows.length), column: header.length } };
    sheet.views = [{ state: 'frozen', ySplit: headerIndex }];
  }

  // Ancho de cada columna segun su contenido mas largo (con limites razonables).
  const columns = Math.max(...rows.map(row => row.length), 1);
  for (let col = 1; col <= columns; col++) {
    const longest = rows.reduce((max, row) => {
      const value = row[col - 1];
      const text = typeof value === 'number' ? value.toLocaleString('es-CO') + '  $' : String(value ?? '');
      return Math.max(max, text.length);
    }, 6);
    sheet.getColumn(col).width = Math.min(60, longest + 2);
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.replace(/\.(csv|xlsx)$/i, '') + '.xlsx';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sanitizeSheetName(name: string) {
  return name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Reporte';
}
