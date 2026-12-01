import React, { useState } from 'react';
import { Radio, ShieldCheck, ChevronDown, ChevronUp, Smartphone, Globe } from 'lucide-react';
import { apiFetch, getCollectorPwaUrl, setStoredToken } from '../api';
import { tr, type Lang } from '../i18n';
import type { AuthUser, Site } from '@binpulse/shared';

interface Props {
  lang: Lang;
  onToggleLang: () => void;
  onAuthenticated: (user: AuthUser, sites: Site[]) => void;
}

const DEMO_ACCOUNTS = [
  {
    roleBadge: 'SUPER_ADMIN',
    badgeClass: 'bg-purple-500/20 text-purple-300 border-purple-500/40',
    email: 'admin@binpulse.io',
    descEn: 'Platform Owner — All Sites, Factory Inventory & Simulator God-Mode',
    descTh: 'เจ้าของแพลตฟอร์ม — จัดการทุกไซต์, คลังเซนเซอร์ และแผงจำลองระบบ',
  },
  {
    roleBadge: 'SITE_ADMIN (BU)',
    badgeClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
    email: 'admin@bu.ac.th',
    descEn: 'Bangkok University Rangsit — Add Bins, Gateways, Trucks & Staff',
    descTh: 'ผู้ดูแลไซต์ ม.กรุงเทพ รังสิต — เพิ่มถังขยะ เกตเวย์ รถเก็บ และพนักงาน',
  },
  {
    roleBadge: 'SITE_OPERATOR (BU)',
    badgeClass: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
    email: 'operator@bu.ac.th',
    descEn: 'BU Control Room — Dispatch Routes & Monitor Only (No Site Config)',
    descTh: 'ห้องควบคุม ม.กรุงเทพ — คำนวณเส้นทางและติดตามผล (แก้ไขโครงสร้างไม่ได้)',
  },
  {
    roleBadge: 'SITE_ADMIN (CITY)',
    badgeClass: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
    email: 'admin@rangsit-city.go.th',
    descEn: 'Rangsit Municipality (100 Bins, 4 Gateways) — Full City Scale',
    descTh: 'ผู้ดูแลเทศบาลนครรังสิต (100 ถัง, 4 เกตเวย์) — สเกลระดับเมือง',
  },
  {
    roleBadge: 'SITE_OPERATOR (CITY)',
    badgeClass: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40',
    email: 'dispatch@rangsit-city.go.th',
    descEn: 'Rangsit Fleet Dispatcher — Multi-Trip CVRP Operations',
    descTh: 'เจ้าหน้าที่จัดเส้นทางรถขยะเทศบาลรังสิต',
  },
];

export const LoginScreen: React.FC<Props> = ({ lang, onToggleLang, onAuthenticated }) => {
  const [email, setEmail] = useState('admin@binpulse.io');
  const [password, setPassword] = useState('password123');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDemoDrawer, setShowDemoDrawer] = useState(true);

  const submitLogin = async (targetEmail = email, targetPassword = password) => {
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser; sites: Site[] }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: targetEmail,
          password: targetPassword,
          appType: 'dashboard',
        }),
      });
      setStoredToken(res.token);
      onAuthenticated(res.user, res.sites);
    } catch (err: any) {
      setError(err.message || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col justify-between relative overflow-hidden">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-emerald-900/25 via-slate-950 to-slate-950 pointer-events-none" />

      <header className="relative z-10 flex items-center justify-between px-6 py-4 border-b border-slate-800/80">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center">
            <Radio className="w-5 h-5 text-emerald-400" />
          </div>
          <div>
            <div className="font-bold text-lg tracking-tight flex items-center gap-2">
              BinPulse <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">Cloud SaaS</span>
            </div>
            <p className="text-xs text-slate-400">
              {tr(lang, 'AS923 LoRaWAN Smart Waste Sensing & Predictive Routing', 'ระบบโครงข่ายเซนเซอร์ถังขยะอัจฉริยะและวางแผนเส้นทาง LoRaWAN')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <a
            href={getCollectorPwaUrl()}
            target="_blank"
            rel="noreferrer"
            className="hidden sm:flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:border-emerald-500/50 text-slate-300"
          >
            <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
            {tr(lang, 'Open Collector Mobile PWA (:4522)', 'เปิดแอปคนขับรถเก็บขยะ (:4522)')}
          </a>
          <button
            onClick={onToggleLang}
            className="flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:bg-slate-800"
          >
            <Globe className="w-3.5 h-3.5 text-emerald-400" />
            {lang === 'en' ? 'EN / ไทย' : 'ไทย / EN'}
          </button>
        </div>
      </header>

      <main className="relative z-10 flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-slate-900/90 backdrop-blur-md border border-slate-800 rounded-2xl shadow-2xl p-6 space-y-5">
          <div className="space-y-1">
            <h1 className="text-xl font-bold text-white flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
              {tr(lang, 'Management Portal Sign In', 'เข้าสู่ระบบจัดการศูนย์กลาง')}
            </h1>
            <p className="text-xs text-slate-400">
              {tr(
                lang,
                'Multi-tenant role-based portal for Platform Super Admins, Site Admins & Control Room Operators.',
                'พอร์ทัลแยกสิทธิ์ตามองค์กรสำหรับผู้ดูแลแพลตฟอร์ม ผู้ดูแลไซต์ และเจ้าหน้าที่ควบคุมเส้นทาง'
              )}
            </p>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/40 text-xs text-red-200">
              {error}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitLogin();
            }}
            className="space-y-3.5"
          >
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                {tr(lang, 'Work Email', 'อีเมลผู้ใช้งาน')}
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                {tr(lang, 'Password', 'รหัสผ่าน')}
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold text-sm transition"
            >
              {loading ? tr(lang, 'Signing in...', 'กำลังเข้าสู่ระบบ...') : tr(lang, 'Sign In to Portal', 'เข้าสู่ระบบ')}
            </button>
          </form>

          <div className="pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setShowDemoDrawer((v) => !v)}
              className="w-full flex items-center justify-between text-xs font-medium text-slate-400 hover:text-slate-200 py-1"
            >
              <span>{tr(lang, 'Presentation Quick-Fill Accounts (1-Click)', 'บัญชีสาธิตสำหรับวันนำเสนอ (คลิกเดียว)')}</span>
              {showDemoDrawer ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {showDemoDrawer && (
              <div className="mt-2.5 space-y-2 max-h-64 overflow-y-auto pr-1">
                {DEMO_ACCOUNTS.map((acc) => (
                  <button
                    key={acc.email}
                    type="button"
                    onClick={() => {
                      setEmail(acc.email);
                      setPassword('password123');
                      submitLogin(acc.email, 'password123');
                    }}
                    className="w-full text-left p-2.5 rounded-xl bg-slate-950/90 hover:bg-slate-800/80 border border-slate-800 hover:border-slate-600 transition group"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${acc.badgeClass}`}>
                        {acc.roleBadge}
                      </span>
                      <span className="text-[11px] font-mono text-slate-400 group-hover:text-emerald-300">
                        {acc.email}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">
                      {lang === 'th' ? acc.descTh : acc.descEn}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </main>

      <footer className="relative z-10 text-center py-3 text-[11px] text-slate-500 border-t border-slate-900">
        CE452 Cloud & Sensor Network Final Project • Bangkok University — Rangsit Campus
      </footer>
    </div>
  );
};
