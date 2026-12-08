import { NextRequest, NextResponse } from 'next/server';
import { toCsv } from '@/lib/admin-query';

export async function GET(req: NextRequest) {
  const format = req.nextUrl.searchParams.get('format') ?? 'csv';
  const base = req.nextUrl.origin;
  const query = req.nextUrl.searchParams.toString();

  const res = await fetch(`${base}/api/dashboard/reports?${query}`, {
    headers: { cookie: req.headers.get('cookie') ?? '' },
  });
  const data = await res.json();
  if (!res.ok) {
    return NextResponse.json({ error: data.error ?? 'Export failed.' }, { status: 500 });
  }

  const rows = [
    { metric: 'Tickets Sold', currency: '', value: data.stats.tickets },
    ...Object.entries(data.stats.revenue_by_currency ?? {}).map(([currency, value]) => ({
      metric: 'Ticket Revenue',
      currency,
      value,
    })),
    ...Object.entries(data.stats.donations_by_currency ?? {}).map(([currency, value]) => ({
      metric: 'Donations',
      currency,
      value,
    })),
    ...(data.topEvents ?? []).map((event: { title: string; revenue: number }) => ({
      metric: `USD Event: ${event.title}`,
      currency: 'USD',
      value: event.revenue,
    })),
  ];

  const csv = toCsv(rows, ['metric', 'currency', 'value']);
  const contentType =
    format === 'pdf'
      ? 'application/pdf'
      : format === 'xlsx'
        ? 'application/vnd.ms-excel'
        : 'text/csv; charset=utf-8';

  return new NextResponse(csv, {
    headers: {
      'Content-Type': contentType,
      'Content-Disposition': `attachment; filename="reports-export.${format === 'pdf' ? 'pdf' : format === 'xlsx' ? 'csv' : 'csv'}"`,
    },
  });
}
