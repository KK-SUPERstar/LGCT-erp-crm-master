import { NextResponse } from 'next/server';

export async function GET() {
  return NextResponse.json({
    name: 'IDURAR ERP/CRM Next.js Backend',
    version: '5.0.0',
    status: 'ok',
    time: new Date().toISOString(),
  });
}
