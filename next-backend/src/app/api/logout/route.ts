import { NextResponse } from 'next/server';
import { authenticate, logout } from '@/lib/auth';
import { ok, unauthorized } from '@/lib/http/response';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const admin = await authenticate(req);
  if (!admin) return unauthorized();

  const authHeader = req.headers.get('authorization');
  const token = authHeader && authHeader.split(' ')[1];
  if (token) await logout(admin, token);

  return ok(true, 'Successfully logout');
}
