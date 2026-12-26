/** One shape for every report, used for the screen, the printout and the CSV file. Money is in paisa. */
export interface Column { key: string; label: string; type: 'text' | 'money' | 'number' | 'percent' | 'date' | 'month' }
export interface Section { title: string; note?: string; columns: Column[]; rows: Record<string, any>[]; total?: Record<string, any> }
export interface Report { title: string; from: string; to: string; notes: string[]; sections: Section[] }
