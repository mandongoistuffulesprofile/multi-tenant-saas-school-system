import { useEffect, useId, useState, type CSSProperties, type ReactNode } from "react";
import {
  BookOpen,
  Check,
  CircleCheck,
  ClipboardCheck,
  FileText,
  Printer,
  Receipt,
  Smartphone,
  Users,
  Wallet,
  WifiOff,
} from "lucide-react";
import { posterCopy, type PosterCopy, type PosterId, type PosterLang } from "./posters/copy";

const BLEED_MM = 3;
const BASE_W = 297;
const BASE_H = 420;

const SIZES = {
  a4: { label: "A4", trimW: 210, trimH: 297, scale: 210 / BASE_W },
  a3: { label: "A3", trimW: 297, trimH: 420, scale: 1 },
  a2: { label: "A2", trimW: 420, trimH: 594, scale: 420 / BASE_W },
} as const;

type PosterSize = keyof typeof SIZES;
const POSTER_IDS: PosterId[] = ["platform", "fees", "cbc", "parents"];
const POSTER_NAMES: Record<PosterId | "all", string> = {
  all: "All posters",
  platform: "Whole platform",
  fees: "Fees & M-Pesa",
  cbc: "CBC & teachers",
  parents: "Parents",
};

function readLang(): PosterLang {
  if (typeof window === "undefined") return "en";
  const fromQuery = new URLSearchParams(window.location.search).get("lang");
  if (fromQuery === "sw" || fromQuery === "en") return fromQuery;
  try {
    return localStorage.getItem("app_lang") === "sw" ? "sw" : "en";
  } catch {
    return "en";
  }
}

function readSize(): PosterSize {
  if (typeof window === "undefined") return "a3";
  const fromQuery = new URLSearchParams(window.location.search).get("size");
  if (fromQuery === "a4" || fromQuery === "a3" || fromQuery === "a2") return fromQuery;
  return "a3";
}

function readPoster(): PosterId | "all" {
  if (typeof window === "undefined") return "all";
  const fromQuery = new URLSearchParams(window.location.search).get("poster") || "";
  return (POSTER_IDS as string[]).includes(fromQuery) ? (fromQuery as PosterId) : "all";
}

/** Kenyan geometric border used at the top and bottom of each sheet. */
function KenyanBorder() {
  const id = useId().replace(/:/g, "");
  const patternId = `ke-border-${id}`;
  return (
    <svg
      viewBox="0 0 297 4"
      className="block h-[4mm] w-full shrink-0"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <pattern id={patternId} width="8" height="4" patternUnits="userSpaceOnUse">
          <rect width="8" height="4" fill="#F8FAFC" />
          <polygon
            points="4,0.55 7.35,2 4,3.45 0.65,2"
            fill="none"
            stroke="#059669"
            strokeWidth="0.32"
          />
          <circle cx="4" cy="2" r="0.62" fill="#D97706" />
          <line x1="0" y1="0.15" x2="8" y2="0.15" stroke="#0F172A" strokeWidth="0.25" />
          <line x1="0" y1="3.85" x2="8" y2="3.85" stroke="#0F172A" strokeWidth="0.25" />
        </pattern>
      </defs>
      <rect width="297" height="4" fill={`url(#${patternId})`} />
    </svg>
  );
}

function TermlyMark({ sub }: { sub: string }) {
  return (
    <div className="flex items-center gap-[3mm]">
      <div className="flex h-[13mm] w-[13mm] shrink-0 items-center justify-center rounded-[3mm] bg-emerald-600 text-white shadow-sm">
        <span className="font-display text-[25px] font-black leading-none">T</span>
      </div>
      <div>
        <div className="font-display text-[25px] font-extrabold leading-none tracking-[-0.04em] text-slate-950">
          termly.co.ke
        </div>
        <div className="mt-[1mm] text-[10px] font-semibold text-emerald-700">{sub}</div>
      </div>
    </div>
  );
}

/** Simple flat illustrations of Kenyan primary-school learners. No stock or AI faces. */
function PupilAvatar({ index, size = 34 }: { index: number; size?: number }) {
  const id = useId().replace(/:/g, "");
  const clipId = `pupil-${id}`;
  const variants = [
    { skin: "#7C4A27", hair: "#1C1917", bg: "#D1FAE5", uniform: "#0F172A", style: "puffs" },
    { skin: "#8D5524", hair: "#171412", bg: "#FEF3C7", uniform: "#047857", style: "short" },
    { skin: "#A46A3F", hair: "#1C1917", bg: "#DBEAFE", uniform: "#0F172A", style: "braids" },
    { skin: "#6F4424", hair: "#171412", bg: "#FCE7F3", uniform: "#047857", style: "short" },
  ];
  const v = variants[index % variants.length];
  const isGirl = v.style === "puffs" || v.style === "braids";
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="block shrink-0">
      <defs>
        <clipPath id={clipId}>
          <circle cx="32" cy="32" r="32" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <rect width="64" height="64" fill={v.bg} />
        <path d="M4 64c2-14 12-21 28-21s26 7 28 21z" fill={v.uniform} />
        <path d="M25 45l7 7 7-7" fill="none" stroke="#F8FAFC" strokeWidth="2.8" strokeLinecap="round" />
        <rect x="28" y="37" width="8" height="11" rx="4" fill={v.skin} />
        <circle cx="20.5" cy="28" r="2.2" fill={v.skin} />
        <circle cx="43.5" cy="28" r="2.2" fill={v.skin} />
        <ellipse cx="32" cy="27" rx="11.4" ry="12.6" fill={v.skin} />
        {v.style === "puffs" && (
          <>
            <circle cx="19.5" cy="17.5" r="5" fill={v.hair} />
            <circle cx="44.5" cy="17.5" r="5" fill={v.hair} />
            <path d="M20 26c0-8 5-13 12-13s12 5 12 13c-2-3-4-4-6-4-2-5-8-5-10 0-2 0-5 1-8 4z" fill={v.hair} />
          </>
        )}
        {v.style === "braids" && (
          <>
            <path d="M19 27c0-8 5-13 13-13s13 5 13 13c-2-3-4-4-6-4-2-5-8-5-10 0-3 0-7 1-10 4z" fill={v.hair} />
            <path d="M20 26c-2 5-2 11 0 15" fill="none" stroke={v.hair} strokeWidth="2.6" strokeLinecap="round" />
            <path d="M44 26c2 5 2 11 0 15" fill="none" stroke={v.hair} strokeWidth="2.6" strokeLinecap="round" />
          </>
        )}
        {v.style === "short" && (
          <path d="M20.5 25.5c0-7.5 5-12 11.5-12s11.5 4.5 11.5 12c-2-2.5-4-3.5-6-3.5-2-3.5-9-3.5-11 0-2 0-4 1-6 3.5z" fill={v.hair} />
        )}
        <circle cx="27.6" cy="27.2" r="1.25" fill="#0F172A" />
        <circle cx="36.4" cy="27.2" r="1.25" fill="#0F172A" />
        <path d="M28 32.2c2.3 2.2 5.7 2.2 8 0" fill="none" stroke="#5B2E16" strokeWidth="1.25" strokeLinecap="round" />
        {isGirl && <circle cx="32" cy="30" r="0.7" fill="#5B2E16" />}
      </g>
    </svg>
  );
}

function PosterHeader({ c }: { c: PosterCopy }) {
  return (
    <div className="flex items-center justify-between gap-[5mm] border-b border-slate-200 pb-[4.5mm]">
      <TermlyMark sub={c.common.brandSub} />
      <span className="rounded-full bg-emerald-600 px-[5mm] py-[2.5mm] text-[10px] font-extrabold uppercase tracking-[0.12em] text-white">
        {c.common.badge}
      </span>
    </div>
  );
}

function QrCta({ c }: { c: PosterCopy }) {
  return (
    <div className="flex items-center gap-[4mm] rounded-[5mm] bg-emerald-600 px-[5mm] py-[4mm] text-white">
      <div className="rounded-[2.5mm] bg-white p-[2mm] shadow-sm">
        <img
          src="/posters/termly-qr.svg"
          alt="QR code for termly.co.ke"
          className="block h-[28mm] w-[28mm]"
        />
      </div>
      <div>
        <div className="text-[8px] font-bold uppercase tracking-[0.18em] text-emerald-100">
          {c.common.scan}
        </div>
        <div className="mt-[1.5mm] text-[21px] font-extrabold leading-none">termly.co.ke</div>
        <div className="mt-[2mm] max-w-[52mm] text-[8.5px] leading-snug text-emerald-50">
          {c.common.schoolLevel}
        </div>
      </div>
    </div>
  );
}

function PosterFooter({ c }: { c: PosterCopy }) {
  return (
    <div className="mt-[5mm] flex items-stretch justify-between gap-[5mm] rounded-[5mm] bg-slate-950 p-[5mm] text-white">
      <div className="flex min-w-0 flex-1 flex-col justify-center">
        <div className="text-[8.5px] font-bold uppercase tracking-[0.2em] text-emerald-300">
          {c.common.freeDemo}
        </div>
        <div className="mt-[2mm] text-[27px] font-extrabold leading-[1.04] tracking-[-0.03em]">
          {c.common.bookDemo} <span className="text-emerald-400">at termly.co.ke</span>
        </div>
        <div className="mt-[4mm] flex flex-wrap items-center gap-x-[6mm] gap-y-[2mm] text-[12px] font-semibold">
          <span className="inline-flex items-center gap-[2mm]">
            <Smartphone className="h-[4mm] w-[4mm] text-emerald-400" aria-hidden="true" />
            {c.common.callWhatsApp}: +254 704 416 897
          </span>
          <span className="inline-flex items-center gap-[2mm]">
            <FileText className="h-[4mm] w-[4mm] text-emerald-400" aria-hidden="true" />
            {c.common.email}: info@termly.co.ke
          </span>
        </div>
        <div className="mt-[3mm] text-[9px] text-slate-400">{c.common.createdBy}</div>
      </div>
      <div className="shrink-0">
        <QrCta c={c} />
      </div>
    </div>
  );
}

function Hero({ c, eyebrow }: { c: PosterCopy; eyebrow: string }) {
  const p = c.poster1;
  const isPlatform = eyebrow === p.eyebrow;
  const title = isPlatform
    ? [p.titleLine1, p.titleLine2]
    : eyebrow === c.poster2.eyebrow
      ? [c.poster2.titleLine1, c.poster2.titleLine2]
      : eyebrow === c.poster3.eyebrow
        ? [c.poster3.titleLine1, c.poster3.titleLine2]
        : [c.poster4.titleLine1, c.poster4.titleLine2];
  const subtitle = isPlatform
    ? p.subtitle
    : eyebrow === c.poster2.eyebrow
      ? c.poster2.subtitle
      : eyebrow === c.poster3.eyebrow
        ? c.poster3.subtitle
        : c.poster4.subtitle;

  return (
    <div className="mt-[5mm] text-center">
      <span className="inline-flex items-center rounded-full bg-emerald-50 px-[4mm] py-[1.5mm] text-[9.5px] font-extrabold uppercase tracking-[0.16em] text-emerald-700">
        {eyebrow}
      </span>
      <h1 className="mx-auto mt-[3.5mm] max-w-[260mm] font-display text-[58px] font-black leading-[1.02] tracking-[-0.04em] text-slate-950">
        {title[0]}
        <br />
        <span className="text-emerald-600">{title[1]}</span>
      </h1>
      <p className="mx-auto mt-[3.5mm] max-w-[232mm] text-[17px] font-medium leading-[1.35] text-slate-600">
        {subtitle}
      </p>
    </div>
  );
}

function LaptopDashboard({ c }: { c: PosterCopy }) {
  const p = c.poster1;
  return (
    <div className="w-[200mm] shrink-0">
      <div className="rounded-t-[4mm] border border-slate-700 bg-slate-900 p-[2mm] pb-[3mm] shadow-2xl">
        <div className="overflow-hidden rounded-t-[3mm] bg-slate-100">
          <div className="flex items-center justify-between gap-[3mm] border-b border-slate-200 px-[3.5mm] py-[2mm]">
            <div className="flex gap-[1.5mm]">
              <span className="h-[2mm] w-[2mm] rounded-full bg-rose-400" />
              <span className="h-[2mm] w-[2mm] rounded-full bg-amber-400" />
              <span className="h-[2mm] w-[2mm] rounded-full bg-emerald-400" />
            </div>
            <div className="flex items-center gap-[1.5mm] rounded-md border border-slate-200 bg-white px-[5mm] py-[1mm] text-[8.5px] font-medium text-slate-600">
              <span className="font-bold text-emerald-600">https</span>
              {p.address}
            </div>
            <div className="flex items-center gap-[1.5mm]">
              <span className="flex h-[5mm] w-[5mm] items-center justify-center rounded-full bg-emerald-700 text-[6px] font-bold text-white">
                HM
              </span>
              <span className="text-[8.5px] font-semibold text-slate-600">{p.dashboardSub}</span>
            </div>
          </div>

          <div className="grid grid-cols-12 bg-white">
            <aside className="col-span-3 flex flex-col bg-slate-950 p-[3.5mm] text-slate-300">
              <div className="flex items-center gap-[2mm] border-b border-slate-800 pb-[2.5mm]">
                <span className="flex h-[6mm] w-[6mm] items-center justify-center rounded-[1.5mm] bg-emerald-600 text-[8px] font-black text-white">
                  T
                </span>
                <span className="text-[10px] font-extrabold text-white">termly.co.ke</span>
              </div>
              <nav className="mt-[2.5mm] space-y-[1.2mm] text-[8.5px] font-medium">
                {p.nav.map((item, i) => (
                  <div
                    key={item}
                    className={
                      i === 0
                        ? "rounded-md border border-emerald-500/30 bg-emerald-500/20 px-[2mm] py-[1.4mm] font-bold text-emerald-200"
                        : "px-[2mm] py-[1.4mm] text-slate-300"
                    }
                  >
                    {item}
                  </div>
                ))}
              </nav>
              <div className="mt-auto border-t border-slate-800 pt-[2.5mm] text-[7.5px] text-slate-400">
                {p.term}
              </div>
            </aside>

            <div className="col-span-9 bg-slate-50 p-[3.5mm]">
              <div className="flex items-center justify-between gap-[2mm]">
                <div>
                  <div className="text-[12px] font-extrabold tracking-tight text-slate-950">{p.school}</div>
                  <div className="text-[8px] text-slate-500">{p.dashboardSub}</div>
                </div>
                <span className="rounded-md bg-emerald-600 px-[2.5mm] py-[1mm] text-[8px] font-bold text-white">
                  {p.term}
                </span>
              </div>

              <div className="mt-[2.5mm] grid grid-cols-3 gap-[2mm]">
                {p.kpis.map((kpi, i) => (
                  <div key={kpi.label} className="rounded-[2.5mm] border border-slate-200 bg-white p-[2.5mm]">
                    <div className="text-[7.5px] font-semibold text-slate-500">{kpi.label}</div>
                    <div className={`mt-[1mm] text-[13px] font-black ${i === 0 ? "text-emerald-700" : "text-slate-950"}`}>
                      {kpi.value}
                    </div>
                    <div className="mt-[0.8mm] text-[7px] text-slate-500">{kpi.note}</div>
                  </div>
                ))}
              </div>

              <div className="mt-[2.5mm] rounded-[2.5mm] border border-slate-200 bg-white p-[2.5mm]">
                <div className="flex items-center justify-between">
                  <div className="text-[9px] font-extrabold text-slate-950">{p.studentsTitle}</div>
                  <div className="text-[7.5px] text-slate-500">{p.studentsGrade}</div>
                </div>
                <div className="mt-[1.5mm] space-y-[1.2mm]">
                  {p.students.map((student, i) => {
                    const hasBalance = /Bal|Salio/i.test(student.fee);
                    return (
                      <div
                        key={student.name}
                        className="grid grid-cols-[auto_1.25fr_1fr_1fr_1.15fr] items-center gap-[1.8mm] rounded-[2mm] border border-slate-100 bg-slate-50 px-[2mm] py-[1.3mm]"
                      >
                        <PupilAvatar index={i} size={25} />
                        <div className="min-w-0">
                          <div className="truncate text-[8.5px] font-bold text-slate-950">{student.name}</div>
                          <div className="text-[7px] text-slate-500">{student.grade}</div>
                        </div>
                        <span className="truncate rounded bg-emerald-50 px-[1.2mm] py-[0.7mm] text-[7px] font-bold text-emerald-700">
                          {student.level}
                        </span>
                        <span
                          className={`truncate rounded px-[1.2mm] py-[0.7mm] text-[7px] font-bold ${
                            hasBalance ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"
                          }`}
                        >
                          {student.fee}
                        </span>
                        <span className="truncate text-right text-[7px] font-medium text-slate-500">
                          {student.ref}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="mt-[2.5mm] grid grid-cols-3 gap-[2mm]">
                {p.timetable.map((slot) => (
                  <div key={slot.time} className="rounded-[2mm] border border-slate-200 bg-white px-[2.5mm] py-[2mm]">
                    <div className="text-[8px] font-black text-emerald-700">{slot.time}</div>
                    <div className="mt-[0.6mm] truncate text-[8px] font-bold text-slate-950">{slot.subject}</div>
                    <div className="text-[7px] text-slate-500">{slot.grade}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="mx-auto h-[2.5mm] w-[82%] rounded-b-[2.5mm] bg-slate-800 shadow-lg" />
    </div>
  );
}

function ParentPhone({ c, compact = false }: { c: PosterCopy; compact?: boolean }) {
  const p = c.poster1.phone;
  const phone = c.poster4.phone;
  const copy = c.poster1.phone;
  const report = copy.report;
  const label = compact ? p.label : phone.label;
  const school = compact ? p.school : phone.school;
  const child = compact ? p.child : phone.child;
  const attendanceLabel = compact ? p.attendanceLabel : phone.attendanceLabel;
  const attendanceValue = compact ? p.attendanceValue : phone.attendanceValue;
  const balanceLabel = compact ? p.balanceLabel : phone.balanceLabel;
  const balanceValue = compact ? p.balanceValue : phone.balanceValue;
  const reportText = compact ? report : phone.report;
  return (
    <div className={compact ? "w-[62mm] shrink-0" : "w-[96mm] shrink-0"}>
      <div className="overflow-hidden rounded-[7mm] border-[4px] border-slate-900 bg-white shadow-2xl">
        <div className="flex justify-center bg-slate-900 pt-[2mm]">
          <div className="h-[1.5mm] w-[16mm] rounded-full bg-slate-700" />
        </div>
        <div className="bg-emerald-600 px-[3.5mm] py-[3mm] text-white">
          <div className="text-[7px] font-semibold uppercase tracking-[0.14em] text-emerald-100">{label}</div>
          <div className="mt-[0.5mm] text-[11px] font-extrabold leading-tight">{school}</div>
        </div>
        <div className="space-y-[2.2mm] bg-slate-50 p-[3.5mm]">
          <div className="flex items-center gap-[2mm]">
            <PupilAvatar index={0} size={compact ? 30 : 38} />
            <div className="min-w-0">
              <div className="truncate text-[10px] font-extrabold text-slate-950">{child}</div>
              <div className="text-[7.5px] text-slate-500">{c.poster1.phoneGradeLine}</div>
            </div>
          </div>
          <div className="flex items-center justify-between rounded-[2mm] border border-slate-200 bg-white px-[2.5mm] py-[2mm]">
            <span className="text-[8px] text-slate-600">{attendanceLabel}</span>
            <span className="text-[10px] font-black text-slate-950">{attendanceValue}</span>
          </div>
          <div className="flex items-center justify-between rounded-[2mm] border border-slate-200 bg-white px-[2.5mm] py-[2mm]">
            <span className="text-[8px] text-slate-600">{balanceLabel}</span>
            <span className="text-[10px] font-black text-slate-950">{balanceValue}</span>
          </div>
          <div className="flex items-center gap-[1.5mm] rounded-[2mm] bg-emerald-50 px-[2.5mm] py-[2mm] text-[8px] font-bold text-emerald-700">
            <CircleCheck className="h-[3mm] w-[3mm] shrink-0" aria-hidden="true" />
            {reportText}
          </div>
          {!compact && (
            <div className="space-y-[1.5mm]">
              {c.poster4.messages.map((message, i) => (
                <div
                  key={i}
                  className="rounded-[2mm] border border-slate-200 bg-white px-[2.5mm] py-[1.8mm] text-[7.5px] leading-snug text-slate-600"
                >
                  {message}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function PosterPlatform({ c }: { c: PosterCopy }) {
  const p = c.poster1;
  const pillarIcons = [BookOpen, Wallet, ClipboardCheck, Users];
  return (
    <>
      <PosterHeader c={c} />
      <Hero c={c} eyebrow={p.eyebrow} />

      <div className="mt-[4mm] flex flex-wrap items-center justify-center gap-x-[7mm] gap-y-[2mm] text-[9px] font-semibold text-slate-600">
        {p.trust.map((item) => (
          <span key={item} className="inline-flex items-center gap-[1.5mm]">
            <Check className="h-[3mm] w-[3mm] text-emerald-600" aria-hidden="true" />
            {item}
          </span>
        ))}
      </div>

      <div className="relative my-[5mm] flex flex-1 items-center justify-center">
        <div className="relative flex items-end justify-center">
          <LaptopDashboard c={c} />
          <div className="-ml-[7mm] mb-[4mm]">
            <ParentPhone c={c} compact />
          </div>
          <div className="absolute bottom-[4mm] left-[6mm] z-20 flex items-center gap-[2mm] rounded-[3mm] border border-slate-200 bg-white px-[3mm] py-[2mm] shadow-xl">
            <span className="flex h-[6mm] w-[6mm] items-center justify-center rounded-full bg-emerald-50 text-emerald-700">
              <Check className="h-[3.5mm] w-[3.5mm]" aria-hidden="true" />
            </span>
            <div>
              <div className="text-[7.5px] font-bold text-slate-950">{p.mpesaToastTitle}</div>
              <div className="text-[9px] font-black text-slate-950">{p.mpesaToastAmount}</div>
              <div className="text-[6.5px] text-slate-500">{p.mpesaToastNote}</div>
            </div>
          </div>
        </div>
      </div>

      <div className="mb-[4mm] grid grid-cols-4 gap-[4mm]">
        {p.pillars.map((pillar, i) => {
          const Icon = pillarIcons[i];
          return (
            <div key={pillar.title} className="rounded-[4mm] border border-slate-200 bg-white p-[3.5mm] shadow-sm">
              <span className="flex h-[8mm] w-[8mm] items-center justify-center rounded-[2mm] bg-emerald-600 text-white">
                <Icon className="h-[4mm] w-[4mm]" aria-hidden="true" />
              </span>
              <div className="mt-[2.5mm] text-[12px] font-extrabold leading-tight text-slate-950">{pillar.title}</div>
              <div className="mt-[1.5mm] text-[8.5px] leading-snug text-slate-600">{pillar.desc}</div>
            </div>
          );
        })}
      </div>

      <div className="mb-[1.5mm] text-center text-[8px] text-slate-500">{c.common.illustrative}</div>
      <PosterFooter c={c} />
    </>
  );
}

function PosterFees({ c }: { c: PosterCopy }) {
  const p = c.poster2;
  return (
    <>
      <PosterHeader c={c} />
      <Hero c={c} eyebrow={p.eyebrow} />

      <div className="mt-[5mm] grid grid-cols-3 gap-[4mm]">
        {p.stats.map((stat, i) => (
          <div
            key={stat.label}
            className={
              i === 0
                ? "rounded-[4mm] bg-slate-950 p-[4mm] text-white shadow-xl"
                : "rounded-[4mm] border border-slate-200 bg-white p-[4mm] shadow-sm"
            }
          >
            <div className={`text-[8px] font-bold uppercase tracking-[0.14em] ${i === 0 ? "text-emerald-300" : "text-slate-500"}`}>
              {stat.label}
            </div>
            <div className={`mt-[1.5mm] text-[24px] font-black leading-none ${i === 0 ? "text-white" : "text-slate-950"}`}>
              {stat.value}
            </div>
          </div>
        ))}
      </div>

      <div className="my-[5mm] grid flex-1 grid-cols-12 gap-[5mm]">
        <div className="col-span-8 flex flex-col rounded-[5mm] border border-slate-200 bg-white p-[5mm] shadow-sm">
          <div className="flex items-center justify-between gap-[3mm] border-b border-slate-100 pb-[3mm]">
            <div>
              <div className="text-[14px] font-extrabold text-slate-950">{p.ledgerTitle}</div>
              <div className="mt-[1mm] text-[8.5px] text-slate-500">{p.ledgerTerm}</div>
            </div>
            <span className="rounded-full bg-emerald-50 px-[3mm] py-[1.5mm] text-[8px] font-bold text-emerald-700">
              {p.pendingLabel}
            </span>
          </div>
          <div className="mt-[3mm] flex flex-1 flex-col gap-[3mm]">
            <div className="flex flex-1 flex-col justify-center gap-[2mm]">
              {p.rows.map((row, i) => {
                const hasBalance = /Bal|Salio/i.test(row.status);
                return (
                  <div
                    key={row.name}
                    className="flex items-center gap-[3mm] rounded-[3mm] border border-slate-100 bg-slate-50 px-[3mm] py-[2.5mm]"
                  >
                    <PupilAvatar index={i} size={34} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[10px] font-extrabold text-slate-950">{row.name}</div>
                      <div className="text-[7.5px] text-slate-500">
                        {row.adm} · M-Pesa {row.ref}
                      </div>
                    </div>
                    <div className="shrink-0 text-right text-[11px] font-black text-slate-950">{row.amount}</div>
                    <span
                      className={`w-[34mm] shrink-0 rounded-full px-[2.5mm] py-[1.2mm] text-center text-[7.5px] font-bold ${
                        hasBalance ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"
                      }`}
                    >
                      {row.status}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="rounded-[3mm] border border-slate-100 bg-slate-50 p-[3mm]">
              <div className="flex items-center justify-between">
                <div className="text-[9px] font-extrabold text-slate-950">{p.chartTitle}</div>
                <div className="text-[7.5px] text-slate-500">{p.ledgerTerm}</div>
              </div>
              <div className="mt-[2mm] space-y-[1.5mm]">
                {p.chartRows.map((row) => (
                  <div key={row.label} className="flex items-center gap-[2mm]">
                    <span className="w-[16mm] shrink-0 text-[7.5px] font-semibold text-slate-600">{row.label}</span>
                    <div className="h-[2.5mm] flex-1 overflow-hidden rounded-full bg-white ring-1 ring-slate-200">
                      <div className="h-full rounded-full bg-emerald-600" style={{ width: `${row.value}%` }} />
                    </div>
                    <span className="w-[8mm] shrink-0 text-right text-[7.5px] font-bold text-slate-950">{row.value}%</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="col-span-4 flex flex-col gap-[5mm]">
          <div className="rounded-[5mm] bg-slate-950 p-[5mm] text-white shadow-xl">
            <div className="flex items-center gap-[2mm]">
              <span className="flex h-[8mm] w-[8mm] items-center justify-center rounded-full bg-emerald-500/15 text-emerald-300">
                <Check className="h-[4mm] w-[4mm]" aria-hidden="true" />
              </span>
              <div className="text-[9px] font-bold uppercase tracking-[0.14em] text-emerald-300">
                {p.receiptTitle}
              </div>
            </div>
            <div className="mt-[4mm] text-[9px] text-slate-300">{p.receiptBody}</div>
            <div className="mt-[1.5mm] text-[27px] font-black leading-none text-white">{p.receiptAmount}</div>
            <div className="mt-[4mm] border-t border-dashed border-white/15 pt-[3mm] text-[8.5px] text-slate-400">
              Receipt · TLAS8K2Q1 · Term 2, 2026
            </div>
          </div>
          <div className="flex flex-1 flex-col justify-between rounded-[5mm] border border-emerald-200 bg-emerald-50 p-[5mm]">
            <div>
              <div className="text-[9px] font-bold uppercase tracking-[0.14em] text-emerald-700">
                {p.reconciliationTitle}
              </div>
              <div className="mt-[2mm] text-[19px] font-black leading-tight text-slate-950">
                {p.reconciliationLine}
              </div>
              <div className="mt-[4mm] space-y-[2.5mm]">
                {p.mpesaChecks.map((check) => (
                  <div key={check} className="flex items-center gap-[2mm] text-[9px] font-semibold text-slate-700">
                    <span className="flex h-[5mm] w-[5mm] items-center justify-center rounded-full bg-emerald-600 text-white">
                      <Check className="h-[3mm] w-[3mm]" aria-hidden="true" />
                    </span>
                    {check}
                  </div>
                ))}
              </div>
            </div>
            <div className="flex flex-col items-center justify-center rounded-[3mm] border border-emerald-200 bg-white/70 px-[4mm] py-[5mm] text-center">
              <span className="flex h-[13mm] w-[13mm] items-center justify-center rounded-full bg-emerald-600 text-white">
                <Check className="h-[6.5mm] w-[6.5mm]" aria-hidden="true" />
              </span>
              <div className="mt-[2mm] text-[27px] font-black leading-none text-slate-950">0</div>
              <div className="mt-[1mm] text-[8px] font-semibold text-slate-600">{p.stats[2].label}</div>
            </div>
            <div>
              <div className="rounded-[3mm] bg-white/70 p-[3mm]">
                <div className="text-[7.5px] font-bold uppercase tracking-[0.12em] text-emerald-700">
                  {p.ledgerTerm}
                </div>
                <div className="mt-[2mm] space-y-[1.5mm]">
                  {p.rows.slice(0, 3).map((row) => (
                    <div key={row.ref} className="flex items-center justify-between gap-[2mm] text-[8px]">
                      <span className="font-mono font-semibold text-slate-700">{row.ref}</span>
                      <span className="font-bold text-slate-950">{row.amount}</span>
                      <Check className="h-[3mm] w-[3mm] text-emerald-600" aria-hidden="true" />
                    </div>
                  ))}
                </div>
              </div>
              <div className="mt-[4mm] inline-flex items-center gap-[1.5mm] text-[8px] font-semibold text-emerald-700">
                <CircleCheck className="h-[3.5mm] w-[3.5mm]" aria-hidden="true" />
                {c.common.illustrative}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="mb-[4mm] grid grid-cols-3 gap-[4mm]">
        {p.bullets.map((bullet) => (
          <div key={bullet.title} className="rounded-[4mm] border border-slate-200 bg-white p-[4mm] shadow-sm">
            <div className="flex items-center gap-[2mm]">
              <span className="flex h-[6mm] w-[6mm] items-center justify-center rounded-full bg-emerald-600 text-white">
                <Check className="h-[3.5mm] w-[3.5mm]" aria-hidden="true" />
              </span>
              <div className="text-[11px] font-extrabold text-slate-950">{bullet.title}</div>
            </div>
            <div className="mt-[2mm] text-[8.5px] leading-snug text-slate-600">{bullet.desc}</div>
          </div>
        ))}
      </div>

      <PosterFooter c={c} />
    </>
  );
}

function PosterCbc({ c }: { c: PosterCopy }) {
  const p = c.poster3;
  return (
    <>
      <PosterHeader c={c} />
      <Hero c={c} eyebrow={p.eyebrow} />

      <div className="my-[5mm] grid flex-1 grid-cols-12 gap-[5mm]">
        <div className="col-span-8 flex flex-col rounded-[5mm] border border-slate-200 bg-white p-[5mm] shadow-sm">
          <div className="flex items-center justify-between gap-[3mm] border-b border-slate-100 pb-[3mm]">
            <div>
              <div className="text-[14px] font-extrabold text-slate-950">{p.reportTitle}</div>
              <div className="mt-[1mm] text-[8.5px] text-slate-500">{p.reportGrade}</div>
            </div>
            <span className="rounded-full bg-emerald-50 px-[3mm] py-[1.5mm] text-[8px] font-bold text-emerald-700">
              CBC
            </span>
          </div>
          <div className="mt-[3mm] flex flex-1 flex-col justify-between gap-[2mm]">
            {p.reportRows.map((row) => (
              <div
                key={row.area}
                className="flex items-center gap-[3mm] rounded-[3mm] border border-slate-100 bg-slate-50 px-[3mm] py-[3.5mm]"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[10px] font-extrabold text-slate-950">{row.area}</div>
                  <div className="text-[7.5px] text-slate-500">{row.strand}</div>
                </div>
                <span
                  className={`rounded-[1.5mm] px-[2.5mm] py-[1.2mm] text-[8px] font-black ${
                    row.level === "EE" ? "bg-emerald-600 text-white" : "bg-sky-100 text-sky-700"
                  }`}
                >
                  {row.level}
                </span>
                <span className="w-[26mm] shrink-0 text-[8px] font-semibold text-slate-600">{row.label}</span>
              </div>
            ))}
          </div>
          <div className="mt-[3mm] flex items-center gap-[1.5mm] border-t border-slate-100 pt-[2.5mm] text-[8px] text-slate-500">
            <Check className="h-[3mm] w-[3mm] text-emerald-600" aria-hidden="true" />
            {p.reportFooter}
          </div>
        </div>

        <div className="col-span-4 flex flex-col gap-[4mm]">
          <div className="flex flex-1 flex-col rounded-[5mm] border border-slate-200 bg-white p-[5mm] shadow-sm">
            <div className="text-[12px] font-extrabold text-slate-950">{p.attendanceTitle}</div>
            <div className="mt-[3mm] flex flex-1 flex-col justify-between gap-[2mm]">
              {p.attendanceRows.map((row, i) => {
                const absent = /Absent|Hayupo/i.test(row.status);
                const late = /Late|Amechelewa/i.test(row.status);
                return (
                  <div key={row.name} className="flex items-center gap-[2mm] rounded-[3mm] bg-slate-50 px-[2.5mm] py-[3mm]">
                    <PupilAvatar index={i} size={28} />
                    <span className="min-w-0 flex-1 truncate text-[9px] font-bold text-slate-950">{row.name}</span>
                    <span
                      className={`rounded-full px-[2mm] py-[0.8mm] text-[7px] font-bold ${
                        absent
                          ? "bg-rose-50 text-rose-700"
                          : late
                            ? "bg-amber-50 text-amber-700"
                            : "bg-emerald-50 text-emerald-700"
                      }`}
                    >
                      {row.status}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="mt-[3mm] rounded-[2.5mm] bg-emerald-600 px-[3mm] py-[2mm] text-center text-[9px] font-bold text-white">
              {p.attendanceSave}
            </div>
          </div>
          <div className="rounded-[5mm] border border-emerald-200 bg-emerald-50 p-[4.5mm]">
            <div className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-emerald-700">{p.progressTitle}</div>
            <div className="mt-[2.5mm] space-y-[2mm]">
              {p.progressItems.map((item) => (
                <div key={item.label} className="flex items-center justify-between gap-[2mm]">
                  <span className="text-[8.5px] font-semibold text-slate-700">{item.label}</span>
                  <span className="text-[10px] font-black text-slate-950">{item.value}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="rounded-[5mm] bg-slate-950 p-[4mm] text-white shadow-xl">
            <WifiOff className="h-[5mm] w-[5mm] text-emerald-400" aria-hidden="true" />
            <div className="mt-[2mm] text-[10px] font-bold leading-snug">{p.offline}</div>
          </div>
        </div>
      </div>

      <div className="mb-[4mm] grid grid-cols-3 gap-[4mm]">
        {p.bullets.map((bullet) => (
          <div key={bullet.title} className="rounded-[4mm] border border-slate-200 bg-white p-[4mm] shadow-sm">
            <div className="flex items-center gap-[2mm]">
              <span className="flex h-[6mm] w-[6mm] items-center justify-center rounded-full bg-emerald-600 text-white">
                <Check className="h-[3.5mm] w-[3.5mm]" aria-hidden="true" />
              </span>
              <div className="text-[11px] font-extrabold text-slate-950">{bullet.title}</div>
            </div>
            <div className="mt-[2mm] text-[8.5px] leading-snug text-slate-600">{bullet.desc}</div>
          </div>
        ))}
      </div>

      <PosterFooter c={c} />
    </>
  );
}

function PosterParents({ c }: { c: PosterCopy }) {
  const p = c.poster4;
  return (
    <>
      <PosterHeader c={c} />
      <Hero c={c} eyebrow={p.eyebrow} />

      <div className="my-[5mm] grid flex-1 grid-cols-12 items-center gap-[7mm]">
        <div className="col-span-5 flex justify-center">
          <ParentPhone c={c} />
        </div>
        <div className="col-span-7 flex flex-col gap-[5mm]">
          <div className="rounded-[5mm] border border-slate-200 bg-white p-[5mm] shadow-sm">
            <div className="flex items-center gap-[2mm]">
              <span className="flex h-[8mm] w-[8mm] items-center justify-center rounded-[2mm] bg-emerald-600 text-white">
                <Receipt className="h-[4mm] w-[4mm]" aria-hidden="true" />
              </span>
              <div className="text-[12px] font-extrabold text-slate-950">{p.messagesTitle}</div>
            </div>
            <div className="mt-[3mm] space-y-[2mm]">
              {p.messages.map((message) => (
                <div
                  key={message}
                  className="flex items-start gap-[2mm] rounded-[3mm] border border-slate-100 bg-slate-50 px-[3mm] py-[2.5mm] text-[10px] leading-snug text-slate-700"
                >
                  <CircleCheck className="mt-[0.5mm] h-[3.5mm] w-[3.5mm] shrink-0 text-emerald-600" aria-hidden="true" />
                  {message}
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-[5mm] border border-slate-200 bg-white p-[5mm] shadow-sm">
            <div className="flex items-center justify-between gap-[2mm]">
              <div className="text-[12px] font-extrabold text-slate-950">{c.poster3.reportTitle}</div>
              <span className="rounded-full bg-emerald-50 px-[3mm] py-[1.5mm] text-[8px] font-bold text-emerald-700">
                {c.poster3.reportGrade}
              </span>
            </div>
            <div className="mt-[3mm] grid grid-cols-3 gap-[2mm]">
              {c.poster3.reportRows.slice(0, 3).map((row) => (
                <div key={row.area} className="rounded-[3mm] border border-slate-100 bg-slate-50 px-[3mm] py-[2.5mm]">
                  <div className="truncate text-[9px] font-extrabold text-slate-950">{row.area}</div>
                  <div className="mt-[1.5mm] flex items-center justify-between gap-[1mm]">
                    <span className="text-[7.5px] text-slate-500">{row.label}</span>
                    <span
                      className={`rounded-[1.5mm] px-[2mm] py-[0.7mm] text-[8px] font-black ${
                        row.level === "EE" ? "bg-emerald-600 text-white" : "bg-sky-100 text-sky-700"
                      }`}
                    >
                      {row.level}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-[4mm]">
            {p.steps.map((step) => (
              <div key={step.n} className="rounded-[4mm] border border-slate-200 bg-white p-[4mm] shadow-sm">
                <div className="flex h-[8mm] w-[8mm] items-center justify-center rounded-full bg-emerald-600 text-[13px] font-black text-white">
                  {step.n}
                </div>
                <div className="mt-[2.5mm] text-[11px] font-extrabold leading-tight text-slate-950">{step.title}</div>
                <div className="mt-[1.5mm] text-[8.5px] leading-snug text-slate-600">{step.desc}</div>
              </div>
            ))}
          </div>

          <div className="rounded-[5mm] border border-slate-200 bg-white p-[5mm] shadow-sm">
            <div className="text-[12px] font-extrabold text-slate-950">{p.trustTitle}</div>
            <div className="mt-[3mm] grid grid-cols-3 gap-[3mm]">
              {p.trust.map((item) => (
                <div key={item} className="flex items-start gap-[2mm] text-[9px] font-semibold leading-snug text-slate-700">
                  <span className="mt-[0.5mm] flex h-[4.5mm] w-[4.5mm] shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white">
                    <Check className="h-[3mm] w-[3mm]" aria-hidden="true" />
                  </span>
                  {item}
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-[2mm] rounded-[3mm] border border-emerald-200 bg-emerald-50 px-[4mm] py-[3mm] text-[9px] font-semibold text-emerald-800">
            <Smartphone className="h-[4mm] w-[4mm] shrink-0" aria-hidden="true" />
            {p.parentNote}
          </div>
        </div>
      </div>

      <div className="mb-[2mm] text-center text-[8px] text-slate-500">{c.common.illustrative}</div>
      <PosterFooter c={c} />
    </>
  );
}

function PosterContent({ id, c }: { id: PosterId; c: PosterCopy }) {
  if (id === "platform") return <PosterPlatform c={c} />;
  if (id === "fees") return <PosterFees c={c} />;
  if (id === "cbc") return <PosterCbc c={c} />;
  return <PosterParents c={c} />;
}

function PosterSurface({ children }: { children: ReactNode }) {
  return (
    <div className="poster-sheet flex h-[420mm] w-[297mm] flex-col overflow-hidden bg-[#F8FAFC] text-slate-950">
      <KenyanBorder />
      <div className="flex min-h-0 flex-1 flex-col px-[15mm] pb-[9mm] pt-[7mm]">{children}</div>
      <KenyanBorder />
    </div>
  );
}

export default function MarketingPosters() {
  const [lang, setLang] = useState<PosterLang>(readLang);
  const [size, setSize] = useState<PosterSize>(readSize);
  const [posterFilter, setPosterFilter] = useState<PosterId | "all">(readPoster);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = "Termly posters";
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex, nofollow";
    document.head.appendChild(meta);
    return () => {
      document.title = previousTitle;
      meta.remove();
    };
  }, []);

  const chooseLang = (next: PosterLang) => {
    setLang(next);
    try {
      localStorage.setItem("app_lang", next);
    } catch {
      /* private mode */
    }
  };

  const c = posterCopy[lang];
  const config = SIZES[size];
  const pageW = config.trimW + BLEED_MM * 2;
  const pageH = config.trimH + BLEED_MM * 2;
  const frameStyle: CSSProperties = {
    width: `${pageW}mm`,
    height: `${pageH}mm`,
    padding: `${BLEED_MM}mm`,
  };
  const sheetStyle: CSSProperties = {
    transform: `scale(${config.scale})`,
    transformOrigin: "top left",
  };
  const visible: PosterId[] = posterFilter === "all" ? POSTER_IDS : [posterFilter];

  return (
    <div className="poster-page min-h-screen overflow-x-auto bg-slate-200 pb-12 print:overflow-visible print:bg-white print:p-0">
      <style>{`
        @page { size: ${pageW}mm ${pageH}mm; margin: 0; }
        @media print {
          html, body { background: #fff !important; margin: 0 !important; padding: 0 !important; }
          .poster-toolbar, .no-print { display: none !important; }
          .poster-page { background: #fff !important; padding: 0 !important; overflow: visible !important; }
          .poster-stack { display: block !important; padding: 0 !important; gap: 0 !important; }
          .poster-frame {
            margin: 0 !important;
            box-shadow: none !important;
            break-after: page;
            page-break-after: always;
          }
          .poster-frame:last-child { break-after: auto; page-break-after: auto; }
          .poster-sheet, .poster-sheet * {
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
        }
      `}</style>

      <div className="poster-toolbar no-print sticky top-0 z-50 border-b border-slate-700 bg-slate-950 text-white shadow-lg">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div>
            <div className="text-sm font-bold">Termly posters</div>
            <div className="text-[11px] text-slate-400">
              {config.label} print · includes {BLEED_MM} mm bleed · trim to {config.label}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg bg-white/10 p-1" role="group" aria-label="Poster language">
              {(["en", "sw"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => chooseLang(option)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                    lang === option ? "bg-white text-slate-950" : "text-slate-300 hover:text-white"
                  }`}
                >
                  {option === "en" ? "English" : "Kiswahili"}
                </button>
              ))}
            </div>
            <div className="flex rounded-lg bg-white/10 p-1" role="group" aria-label="Paper size">
              {(Object.keys(SIZES) as PosterSize[]).reverse().map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setSize(option)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                    size === option ? "bg-white text-slate-950" : "text-slate-300 hover:text-white"
                  }`}
                >
                  {SIZES[option].label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-emerald-400"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              Print / Save PDF
            </button>
          </div>
        </div>
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 pb-3">
          {(["all", ...POSTER_IDS] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setPosterFilter(option)}
              className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                posterFilter === option
                  ? "bg-emerald-500 text-slate-950"
                  : "bg-white/10 text-slate-300 hover:bg-white/15 hover:text-white"
              }`}
            >
              {POSTER_NAMES[option]}
            </button>
          ))}
          <span className="ml-auto text-[11px] text-slate-400">
            Unlisted page · not linked from the public cover
          </span>
        </div>
      </div>

      <div className="poster-stack flex flex-col items-center gap-8 px-4 pt-6 print:block print:p-0">
        {visible.map((id) => (
          <section
            key={id}
            data-poster={id}
            className="poster-frame mx-auto shrink-0 overflow-hidden bg-[#F8FAFC] shadow-2xl print:shadow-none"
            style={frameStyle}
          >
            <div className="origin-top-left" style={sheetStyle}>
              <PosterSurface>
                <PosterContent id={id} c={c} />
              </PosterSurface>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
