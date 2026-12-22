import { NextResponse } from 'next/server';
import { query } from '@/lib/db/pool';

export const dynamic = 'force-dynamic';

const FIELDS: Record<string, string> = {
  brandName: 'login_page_brand_name',
  title: 'login_page_title',
  subtitle: 'login_page_subtitle',
  logo: 'login_page_logo',
  showIntro: 'login_page_show_intro',
};

const DEFAULTS: Record<string, string> = {
  brandName: 'MY ERP',
  title: 'Free Open Source ERP / CRM',
  subtitle: 'Accounting / Invoicing / Quote App based on Node.js React.js Ant Design',
  logo: '',
  showIntro: 'true',
};

export async function GET() {
  const settingKeys = Object.values(FIELDS);
  const rows = await query<any>(
    `SELECT "settingKey", "settingValue" FROM "settings"
     WHERE "settingKey" = ANY($1) AND "removed" = false`,
    [settingKeys]
  );

  const stored: Record<string, any> = {};
  for (const r of rows) stored[r.settingKey] = r.settingValue;

  const result: Record<string, any> = {};
  for (const [field, settingKey] of Object.entries(FIELDS)) {
    let value = stored[settingKey];
    if (value === undefined || value === null) {
      value = DEFAULTS[field];
    } else if (field !== 'logo' && typeof value === 'string' && value.trim() === '') {
      value = DEFAULTS[field];
    }
    result[field] = value;
  }

  return NextResponse.json(
    { success: true, result, message: 'site branding loaded' },
    { headers: { 'Cache-Control': 'no-cache' } }
  );
}
