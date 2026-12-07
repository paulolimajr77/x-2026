// Relatórios da CSP (1.32-B). A regra fica em lib/security/csp-report.ts.
import { cspReportMethodNotAllowed, handleCspReport } from '@/lib/security/csp-report'

export const dynamic = 'force-dynamic'

export function POST(request: Request): Promise<Response> {
  return handleCspReport(request)
}

export function GET(): Response {
  return cspReportMethodNotAllowed()
}
