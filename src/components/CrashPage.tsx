import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, History, Plus, User, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { formatMoney } from '../data/platformData';
import { playClickSound, playLoseSound, playWinSound } from '../utils/sound';
import { CrashPlaneSvg } from './GameVisuals';
import { SiteLogo } from './SiteLogo';

type RoundPhase = 'betting' | 'flight' | 'crashed';

interface CrashBet {
  id: string;
  panelIndex: 0 | 1;
  userId: string;
  label: string;
  isMe: boolean;
  amount: number;
  autoCashout: number | null;
  status: 'active' | 'cashed_out' | 'lost';
  cashedOutAt?: number;
  winAmount: number;
  botTarget?: number;
}

interface HistoryPoint {
  id: string;
  mult: number;
}

const PRESET_AMOUNTS = [10, 50, 100, 500, 1000, 5000];
const MIN_BET = 10;
const BETTING_MS = 5000;
const CRASHED_MS = 2600;
const GROWTH_RATE = 0.000072;

function generateCrashPoint(): number {
  const r = Math.random();
  if (r < 0.04) return 1.0;
  const val = 0.97 / (1 - r);
  return Math.min(85, Math.max(1.02, Math.floor(val * 100) / 100));
}

function generateBotBets(roundId: string): CrashBet[] {
  const count = 8 + Math.floor(Math.random() * 6);
  const amounts = [20, 50, 100, 150, 250, 500, 1000, 2000];
  return Array.from({ length: count }).map((_, idx) => {
    const suffix = String(10 + ((idx * 17 + roundId.length * 7) % 89)).padStart(2, '0');
    const amount = amounts[Math.floor(Math.random() * amounts.length)];
    const target = Number((1.18 + Math.random() * 3.8).toFixed(2));
    return {
      id: `bot-${roundId}-${idx}`,
      panelIndex: 0,
      userId: `bot-${idx}`,
      label: `*********${suffix}`,
      isMe: false,
      amount,
      autoCashout: null,
      status: 'active',
      winAmount: 0,
      botTarget: target,
    };
  });
}

const CrashSpinner: React.FC<{ countdown: number }> = ({ countdown }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState(140);
  const maxRef = useRef<number | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => setSize(el.clientWidth || 140);
    update();
    const obs = new ResizeObserver(update);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  if (maxRef.current === null || countdown > maxRef.current) {
    maxRef.current = countdown;
  }

  const segmentCount = 7;
  const elapsedSteps = Math.max(0, (maxRef.current ?? countdown) - countdown);
  const stepAngle = Math.PI / (segmentCount - 1);
  const radius = size * 0.42;
  const markerX = 50 + (radius / size) * 100 * Math.cos(Math.PI / 2);
  const markerY = 50 + (radius / size) * 100 * Math.sin(Math.PI / 2);

  return (
    <div
      ref={containerRef}
      className="pointer-events-none relative"
      style={{ width: 'clamp(115px, 32vw, 150px)', height: 'clamp(115px, 32vw, 150px)' }}
    >
      {Array.from({ length: segmentCount }).map((_, idx) => {
        const angle = Math.PI / 2 + (idx - elapsedSteps) * stepAngle;
        const passed = angle > (3 * Math.PI) / 2 + 0.001;
        const hidden = angle < Math.PI / 2 - 0.001;
        if (hidden) return null;
        const left = 50 + (radius / size) * 100 * Math.cos(angle);
        const top = 50 + (radius / size) * 100 * Math.sin(angle);
        return (
          <span
            key={idx}
            className="absolute rounded-full bg-white"
            style={{
              left: `${left}%`,
              top: `${top}%`,
              width: Math.max(14, size * 0.1),
              height: Math.max(5, size * 0.035),
              transform: `translate(-50%, -50%) translateY(${passed ? 14 : 0}px)`,
              opacity: passed ? 0 : 1,
              transition: 'left 300ms ease-in-out, top 300ms ease-in-out, opacity 300ms ease-out',
              boxShadow: '0 0 4px rgba(255,255,255,0.35)',
            }}
          />
        );
      })}
      <span
        className="absolute rounded-full bg-orange-500 crash-marker-shake"
        style={{
          left: `${markerX}%`,
          top: `${markerY}%`,
          width: Math.max(16, size * 0.11),
          height: Math.max(6, size * 0.04),
          boxShadow: '0 0 10px rgba(249,115,22,0.85)',
        }}
      />
      <span
        key={countdown}
        className="absolute left-1/2 top-1/2 font-mono font-bold leading-none text-white tabular-nums"
        style={{
          fontSize: 'clamp(34px, 9vw, 48px)',
          animation: 'crashSpinnerNumIn 180ms ease-out',
        }}
      >
        {countdown}
      </span>
    </div>
  );
};

export const CrashPage: React.FC = () => {
  const {
    user,
    settings,
    clearCrashNextPoint,
    navigate,
    adjustBalance,
    showPredictions,
    toast,
  } = useApp();

  const minBet = settings.minBet || MIN_BET;
  const maxBet = settings.maxBet || 5000;

  const [phase, setPhase] = useState<RoundPhase>('betting');
  const [roundId, setRoundId] = useState(() => `r-${Date.now()}`);
  const [crashPoint, setCrashPoint] = useState(() => generateCrashPoint());
  const [countdown, setCountdown] = useState(5);
  const [multiplier, setMultiplier] = useState(1.0);
  const [flightProgress, setFlightProgress] = useState(0);
  const [bets, setBets] = useState<CrashBet[]>(() => generateBotBets('init'));
  const [history, setHistory] = useState<HistoryPoint[]>([
    { id: 'h1', mult: 2.41 },
    { id: 'h2', mult: 1.38 },
    { id: 'h3', mult: 11.42 },
    { id: 'h4', mult: 1.85 },
    { id: 'h5', mult: 3.12 },
    { id: 'h6', mult: 1.14 },
  ]);
  const [showHistory, setShowHistory] = useState(true);
  const [rulesOpen, setRulesOpen] = useState(false);

  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const crashPointRef = useRef(crashPoint);
  crashPointRef.current = crashPoint;

  const userSuffix = (user?.account_number ?? '53').slice(-2);
  const myMask = `*********${userSuffix}`;

  // Round state machine loop
  useEffect(() => {
    let rafId = 0;
    let timerId: number | undefined;

    if (phase === 'betting') {
      const start = performance.now();
      const tickCountdown = () => {
        const elapsed = performance.now() - start;
        const left = Math.max(0, Math.ceil((BETTING_MS - elapsed) / 1000));
        setCountdown(left);
        if (elapsed >= BETTING_MS) {
          setPhase('flight');
          return;
        }
        rafId = requestAnimationFrame(tickCountdown);
      };
      rafId = requestAnimationFrame(tickCountdown);
    } else if (phase === 'flight') {
      const flightStart = performance.now();
      const targetCrash = crashPointRef.current;

      const stepFlight = () => {
        const elapsed = performance.now() - flightStart;
        const mult = Math.max(1.0, Math.exp(GROWTH_RATE * elapsed));
        const progress = Math.min(1, elapsed / 6500);

        if (mult >= targetCrash) {
          setMultiplier(targetCrash);
          setFlightProgress(progress);
          setBets((prev) =>
            prev.map((b) => {
              if (b.status === 'active') {
                return { ...b, status: 'lost', winAmount: 0 };
              }
              return b;
            })
          );
          setHistory((prev) => [{ id: roundId, mult: targetCrash }, ...prev].slice(0, 20));
          setPhase('crashed');
          return;
        }

        setMultiplier(mult);
        setFlightProgress(progress);

        // Process auto-cashout & bot cashouts
        setBets((prev) => {
          let changed = false;
          const next = prev.map((b) => {
            if (b.status !== 'active') return b;
            if (!b.isMe && b.botTarget && mult >= b.botTarget) {
              changed = true;
              return {
                ...b,
                status: 'cashed_out' as const,
                cashedOutAt: b.botTarget,
                winAmount: Math.round(b.amount * b.botTarget * 100) / 100,
              };
            }
            if (b.isMe && b.autoCashout && mult >= b.autoCashout) {
              changed = true;
              const payout = Math.round(b.amount * b.autoCashout * 100) / 100;
              setTimeout(() => {
                adjustBalance(payout);
                playWinSound();
                toast.success(`تحصيل تلقائي +${payout.toFixed(2)} ج.م`);
              }, 0);
              return {
                ...b,
                status: 'cashed_out' as const,
                cashedOutAt: b.autoCashout,
                winAmount: payout,
              };
            }
            return b;
          });
          return changed ? next : prev;
        });

        rafId = requestAnimationFrame(stepFlight);
      };
      rafId = requestAnimationFrame(stepFlight);
    } else if (phase === 'crashed') {
      // Check if user had an active bet that crashed
      setBets((prev) => {
        const hadMyLoss = prev.some((b) => b.isMe && b.status === 'lost');
        if (hadMyLoss) {
          setTimeout(() => playLoseSound(), 0);
        }
        return prev;
      });
      timerId = window.setTimeout(() => {
        const nextId = `r-${Date.now()}`;
        const forced = settings.crashNextPoint;
        const nextCrash =
          forced && forced >= 1.0 ? forced : generateCrashPoint();
        if (forced && forced >= 1.0) {
          clearCrashNextPoint();
        }
        setRoundId(nextId);
        setCrashPoint(nextCrash);
        setMultiplier(1.0);
        setFlightProgress(0);
        setCountdown(5);
        setBets(generateBotBets(nextId));
        setPhase('betting');
      }, CRASHED_MS);
    }

    return () => {
      cancelAnimationFrame(rafId);
      if (timerId) clearTimeout(timerId);
    };
  }, [phase, roundId, adjustBalance, settings.crashNextPoint, clearCrashNextPoint]);

  function placeBet(panelIndex: 0 | 1, amount: number, autoCashout: number | null) {
    if (phase !== 'betting') return;
    const currentBalance = user?.balance ?? 0;
    if (currentBalance <= 0) {
      toast.error(`رصيدك صفر! يرجى الإيداع أولاً (الحد الأدنى ${settings.minDeposit} ج.م)`);
      return;
    }
    if (!amount || amount < minBet || amount > maxBet) {
      toast.error(`الرهان من ${minBet} إلى ${maxBet} ج.م`);
      return;
    }
    if (currentBalance < amount) {
      toast.error('الرصيد غير كافٍ، يرجى الإيداع أولاً');
      return;
    }
    const alreadyOnPanel = bets.some((b) => b.isMe && b.panelIndex === panelIndex);
    if (alreadyOnPanel) return;

    adjustBalance(-amount);
    playClickSound();
    const newBet: CrashBet = {
      id: `me-${roundId}-${panelIndex}`,
      panelIndex,
      userId: user?.id ?? 'me',
      label: myMask,
      isMe: true,
      amount,
      autoCashout,
      status: 'active',
      winAmount: 0,
    };
    setBets((prev) => [newBet, ...prev]);
  }

  function cashOut(panelIndex: 0 | 1) {
    if (phase !== 'flight') return;
    const myBet = bets.find(
      (b) => b.isMe && b.panelIndex === panelIndex && b.status === 'active'
    );
    if (!myBet) return;
    const cashedMult = Math.floor(multiplier * 100) / 100;
    const payout = Math.round(myBet.amount * cashedMult * 100) / 100;
    adjustBalance(payout);
    playWinSound();
    toast.success(`ربحت ${payout.toFixed(2)} ج.م (x${cashedMult.toFixed(2)})`);
    setBets((prev) =>
      prev.map((b) =>
        b.id === myBet.id
          ? { ...b, status: 'cashed_out', cashedOutAt: cashedMult, winAmount: payout }
          : b
      )
    );
  }

  const stats = useMemo(() => {
    const totalBets = bets.reduce((s, b) => s + b.amount, 0);
    const totalWin = bets.reduce((s, b) => s + b.winAmount, 0);
    return { count: bets.length, totalBets, totalWin };
  }, [bets]);

  // Curve geometry
  const progress = phase === 'betting' ? 0 : flightProgress;
  const calcX = (t: number) => 6 + t * 76;
  const calcY = (t: number) => 92 - 76 * Math.pow(t, 1.85);
  const curX = calcX(progress);
  const curY = calcY(progress);

  const curvePath = useMemo(() => {
    let d = `M ${calcX(0).toFixed(2)} ${calcY(0).toFixed(2)}`;
    for (let i = 1; i <= 40; i++) {
      const t = (progress * i) / 40;
      d += ` L ${calcX(t).toFixed(2)} ${calcY(t).toFixed(2)}`;
    }
    return d;
  }, [progress]);

  const areaPath = `${curvePath} L ${curX.toFixed(2)} 92 L ${calcX(0).toFixed(2)} 92 Z`;

  const myBet0 = bets.find((b) => b.isMe && b.panelIndex === 0);
  const myBet1 = bets.find((b) => b.isMe && b.panelIndex === 1);

  return (
    <div
      className="min-h-dvh w-full bg-[var(--crash-bg)] text-white pb-[max(2rem,env(safe-area-inset-bottom))]"
      dir="ltr"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between px-4 pt-[max(1.25rem,env(safe-area-inset-top))] pb-4">
        <button
          type="button"
          onClick={() => navigate('lobby')}
          className="text-white/90 hover:text-white p-1"
          aria-label="رجوع"
        >
          <ArrowRight size={26} className="rotate-180" strokeWidth={2.5} />
        </button>

        <div className="flex items-center gap-2 rounded-full bg-[#202235] px-4 py-2 border border-white/5">
          <span className="font-mono text-[14px] font-bold tabular-nums" dir="rtl">
            ج.م {formatMoney(user?.balance ?? 0)}
          </span>
          <button
            type="button"
            onClick={() => navigate('deposit')}
            className="grid h-5 w-5 place-items-center rounded-full text-[#43e55b]"
            aria-label="إيداع"
          >
            <Plus size={18} strokeWidth={3} />
          </button>
        </div>

        <SiteLogo lightText name={settings.platformName} className="h-8 w-20" />
      </div>

      {/* Sub-navigation bar */}
      <div className="bg-[#1a1c2c] px-2 py-2">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setRulesOpen(true)}
            className="rounded px-3 py-1.5 text-[12px] font-bold tracking-wider border border-[#ff6a00] text-[#ff6a00] bg-transparent hover:bg-[#ff6a00]/10 transition-colors"
          >
            الشروط والأحكام
          </button>
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className={`flex items-center justify-center gap-2 rounded px-3 py-1.5 text-[12px] font-bold tracking-wider transition-colors ${
              showHistory
                ? 'bg-gradient-to-r from-[#ff6a00] to-[#ee4d00] text-white shadow-lg shadow-orange-900/20'
                : 'border border-[#ff6a00] text-[#ff6a00] bg-transparent'
            }`}
          >
            <History size={14} strokeWidth={2.5} />
            السجل
          </button>
        </div>
      </div>

      {/* Flight Canvas */}
      <div className="px-3 mt-2">
        <div className="relative h-[240px] rounded-lg bg-gradient-to-b from-[#1a1c2c] to-[#14162a] overflow-hidden border border-white/5">
          {showPredictions && (
            <div className="absolute right-3 top-3 z-30 w-[172px] rounded-[6px] border border-amber-300/70 bg-amber-300 px-3 py-2 text-right shadow-[0_4px_14px_rgba(0,0,0,0.22)]">
              <p className="text-[10px] font-bold leading-none text-amber-950/75">
                {phase === 'crashed' ? 'نتيجة الانفجار المؤكدة' : 'نقطة انفجار الجولة الحالية'}
              </p>
              <p className="mt-1 font-mono text-[19px] font-extrabold leading-none text-amber-950 tabular-nums">
                {phase === 'betting' ? '1.00' : crashPoint.toFixed(2)}x
              </p>
            </div>
          )}

          <svg
            className="absolute inset-0 h-full w-full"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path
              d="M0 62 L12 52 L22 60 L34 46 L46 58 L58 48 L70 60 L82 50 L92 58 L100 52 L100 100 L0 100 Z"
              fill="rgba(255,255,255,0.035)"
            />
            <path
              d="M0 72 L10 64 L20 71 L32 60 L44 70 L56 62 L68 72 L80 64 L90 71 L100 66 L100 100 L0 100 Z"
              fill="rgba(255,255,255,0.045)"
            />
            {[16, 32, 48, 64, 80].map((y) => (
              <line
                key={y}
                x1="2"
                x2="100"
                y1={y}
                y2={y}
                stroke="rgba(255,255,255,0.09)"
                strokeDasharray="1.2 2"
                strokeWidth="0.3"
              />
            ))}
            <line x1="3" x2="3" y1="4" y2="92" stroke="rgba(255,255,255,0.18)" strokeWidth="0.4" />
            <line x1="3" x2="100" y1="92" y2="92" stroke="rgba(255,255,255,0.18)" strokeWidth="0.4" />

            {phase !== 'betting' && (
              <>
                <path d={areaPath} fill="rgba(255,204,0,0.08)" />
                <path
                  d={curvePath}
                  fill="none"
                  stroke="rgba(255,215,0,0.28)"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d={curvePath}
                  fill="none"
                  stroke="#ffcc00"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </>
            )}
          </svg>

          {phase === 'flight' && (
            <div
              className="absolute pointer-events-none"
              style={{
                left: `${curX}%`,
                top: `${curY}%`,
                transform: 'translate(-50%, -50%) rotate(-12deg)',
              }}
            >
              <CrashPlaneSvg className="h-12 w-16 drop-shadow-[0_0_14px_rgba(255,204,0,0.85)]" />
            </div>
          )}

          {phase === 'crashed' && (
            <div
              key={roundId}
              className="pointer-events-none absolute"
              style={{ left: `${curX}%`, top: `${curY}%` }}
            >
              {[
                { s: 34, x: -26, y: -20, c: 'rgba(150,120,110,0.85)', d: 0 },
                { s: 30, x: 20, y: -26, c: 'rgba(170,140,125,0.8)', d: 60 },
                { s: 26, x: -6, y: -34, c: 'rgba(190,160,140,0.75)', d: 120 },
                { s: 28, x: 28, y: 6, c: 'rgba(140,110,100,0.8)', d: 90 },
                { s: 24, x: -30, y: 8, c: 'rgba(160,130,115,0.8)', d: 150 },
                { s: 22, x: 4, y: 18, c: 'rgba(230,190,80,0.8)', d: 40 },
              ].map((puff, idx) => (
                <span
                  key={idx}
                  className="crash-puff absolute rounded-full blur-[2px]"
                  style={
                    {
                      width: puff.s,
                      height: puff.s,
                      background: puff.c,
                      '--px': `${puff.x}px`,
                      '--py': `${puff.y}px`,
                      animationDelay: `${puff.d}ms`,
                    } as React.CSSProperties
                  }
                />
              ))}
            </div>
          )}

          {phase === 'betting' && (
            <div className="absolute right-3 bottom-4 z-20">
              <CrashSpinner countdown={countdown} />
            </div>
          )}

          {phase !== 'betting' && (
            <div className="absolute bottom-4 right-4 text-right">
              <div
                className={`font-mono text-[44px] font-extrabold leading-none tracking-tight tabular-nums ${
                  phase === 'crashed' ? 'text-red-500' : 'text-white'
                }`}
              >
                {multiplier.toFixed(2)}x
              </div>
              {phase === 'crashed' && (
                <div className="mt-1 text-xs font-bold text-red-400" dir="rtl">
                  انفجرت الطائرة!
                </div>
              )}
            </div>
          )}
        </div>

        {/* History Strip */}
        {showHistory && (
          <div className="mt-2 flex gap-1.5 overflow-x-auto no-scrollbar pb-1">
            {history.map((h) => (
              <div
                key={h.id}
                className={`shrink-0 rounded-full bg-[#1a1c2c] border border-white/5 px-2.5 py-1 text-[11px] font-bold font-mono tabular-nums ${
                  h.mult >= 10
                    ? 'text-[#e4c34b]'
                    : h.mult >= 2
                      ? 'text-[#43e55b]'
                      : 'text-[#ff6a6a]'
                }`}
              >
                {h.mult.toFixed(2)}x
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Dual Bet Controls */}
      <div className="px-3 mt-3 space-y-2">
        <BetControlPanel
          panelIndex={0}
          phase={phase}
          balance={user?.balance ?? 0}
          myBet={myBet0}
          liveMultiplier={multiplier}
          onPlace={(amt, auto) => placeBet(0, amt, auto)}
          onCashOut={() => cashOut(0)}
          onInsufficient={() =>
            toast.error(`رصيدك صفر! يرجى الإيداع أولاً (الحد الأدنى ${settings.minDeposit} ج.م)`)
          }
        />
        <BetControlPanel
          panelIndex={1}
          phase={phase}
          balance={user?.balance ?? 0}
          myBet={myBet1}
          liveMultiplier={multiplier}
          onPlace={(amt, auto) => placeBet(1, amt, auto)}
          onCashOut={() => cashOut(1)}
          onInsufficient={() =>
            toast.error(`رصيدك صفر! يرجى الإيداع أولاً (الحد الأدنى ${settings.minDeposit} ج.م)`)
          }
        />
      </div>

      {/* Orange Live Stats Strip */}
      <div className="mt-3 grid grid-cols-3 border-y border-white/20 bg-gradient-to-r from-[#ff6a00] to-[#ee4d00] px-3 py-2 text-center text-white">
        <div>
          <div className="text-[10px] font-bold opacity-85">عدد الرهانات</div>
          <div className="mt-0.5 flex items-center justify-center gap-1 text-[12px] font-black tabular-nums">
            <User size={11} strokeWidth={3} />
            {stats.count}
          </div>
        </div>
        <div className="border-x border-white/20">
          <div className="text-[10px] font-bold opacity-85">إجمالي الرهانات</div>
          <div className="mt-0.5 text-[12px] font-black tabular-nums">
            {formatMoney(stats.totalBets)} ج.م
          </div>
        </div>
        <div>
          <div className="text-[10px] font-bold opacity-85">إجمالي الأرباح</div>
          <div className="mt-0.5 text-[12px] font-black tabular-nums">
            {formatMoney(stats.totalWin)} ج.م
          </div>
        </div>
      </div>

      {/* Live Round Bets Table */}
      <div className="mt-1">
        <div className="grid grid-cols-[1.3fr_0.7fr_1fr_1fr] border-b border-white/5 px-3 py-2 text-[10px] font-bold text-white/50">
          <div>المستخدم</div>
          <div className="text-center">المضاعف</div>
          <div className="text-right">الرهان</div>
          <div className="text-right">الربح</div>
        </div>
        <div className="divide-y divide-white/5">
          {bets.map((b, idx) => {
            const multText =
              b.status === 'cashed_out' && b.cashedOutAt
                ? `x${b.cashedOutAt.toFixed(2)}`
                : 'x0';
            const multColor =
              b.status === 'cashed_out'
                ? 'text-[#43e55b]'
                : b.status === 'lost'
                  ? 'text-[#ff6a6a]'
                  : 'text-white/45';
            return (
              <div
                key={b.id}
                className={`grid grid-cols-[1.3fr_0.7fr_1fr_1fr] items-center px-3 py-2 text-[11px] font-semibold tabular-nums ${
                  idx % 2 === 0 ? 'bg-[#1a1c2c]/35' : 'bg-transparent'
                } ${b.isMe ? 'ring-1 ring-inset ring-[#ff6a00]/50 bg-[#ff6a00]/10' : ''}`}
              >
                <div className="truncate font-medium text-white/85">
                  {b.isMe ? `${b.label} (أنت)` : b.label}
                </div>
                <div className={`text-center font-bold ${multColor}`}>{multText}</div>
                <div className="text-right font-bold text-white/85">{formatMoney(b.amount)}</div>
                <div
                  className={`text-right font-bold ${
                    b.winAmount > 0 ? 'text-[#e4c34b]' : 'text-white/60'
                  }`}
                >
                  {b.winAmount > 0 ? formatMoney(b.winAmount) : '0'}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Rules Modal */}
      {rulesOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={() => setRulesOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-xl bg-[#24263b] border border-white/10 p-5 space-y-3 text-right text-white"
            dir="rtl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-2">
              <h2 className="font-bold text-base">قواعد لعبة الطائرة (Crash)</h2>
              <button type="button" onClick={() => setRulesOpen(false)} aria-label="إغلاق">
                <X size={20} className="text-white/60" />
              </button>
            </div>
            <ul className="space-y-2 text-xs text-white/80 leading-relaxed list-disc pr-4">
              <li>ضع رهانك قبل انتهاء عداد الـ 5 ثوانٍ وإقلاع الطائرة.</li>
              <li>مع ارتفاع الطائرة يتضاعف ربحك لحظة بلحظة من 1.00x فصاعداً.</li>
              <li>اضغط "تحصيل الأرباح" قبل انفجار الطائرة لحفظ مكسبك، أو فعّل "تحصيل تلقائي".</li>
              <li>يمكنك اللعب برهانين متزامنين أو تفعيل اللعب التلقائي.</li>
            </ul>
            <button
              type="button"
              onClick={() => setRulesOpen(false)}
              className="w-full rounded-lg bg-[#ff6a00] py-2.5 text-sm font-bold text-white"
            >
              فهمت، ابدأ اللعب
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

const BetControlPanel: React.FC<{
  panelIndex: 0 | 1;
  phase: RoundPhase;
  balance: number;
  myBet: CrashBet | undefined;
  liveMultiplier: number;
  onPlace: (amount: number, autoCashout: number | null) => void;
  onCashOut: () => void;
  onInsufficient: () => void;
}> = ({ phase, balance, myBet, liveMultiplier, onPlace, onCashOut, onInsufficient }) => {
  const [amountStr, setAmountStr] = useState('10');
  const [autoPlay, setAutoPlay] = useState(false);
  const [autoCashoutEnabled, setAutoCashoutEnabled] = useState(false);
  const [autoCashoutStr, setAutoCashoutStr] = useState('2.00');
  const [queuedAmount, setQueuedAmount] = useState<number | null>(null);

  const canBet = phase === 'betting' && !myBet;
  const canCashout = phase === 'flight' && !!myBet && myBet.status === 'active';
  const canQueue = !canBet && !canCashout && (!myBet || myBet.status !== 'active');

  const getAutoVal = () => {
    if (!autoCashoutEnabled) return null;
    const v = parseFloat(autoCashoutStr);
    return v && v >= 1.01 ? v : null;
  };

  useEffect(() => {
    if (canBet && queuedAmount !== null) {
      const amt = queuedAmount;
      setQueuedAmount(null);
      onPlace(amt, getAutoVal());
    } else if (canBet && autoPlay && !myBet) {
      const amt = parseFloat(amountStr);
      if (amt >= MIN_BET && balance >= amt) {
        onPlace(amt, getAutoVal());
      } else if (balance < amt) {
        setAutoPlay(false);
      }
    }
  }, [canBet]);

  return (
    <div
      className={`rounded-md bg-[var(--crash-surface)] p-2.5 border ${
        myBet?.status === 'active' ? 'border-[#43e55b]/40' : 'border-white/5'
      }`}
    >
      <div className="flex gap-2">
        <div className="relative flex-1">
          <input
            type="number"
            value={amountStr}
            onChange={(e) => setAmountStr(e.target.value)}
            min={MIN_BET}
            className="h-10 w-full rounded-[4px] bg-white px-3 pr-9 text-[17px] font-bold text-[#14162a] outline-none tabular-nums"
          />
          <button
            type="button"
            onClick={() => setAmountStr('')}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
            aria-label="مسح"
          >
            <X size={18} strokeWidth={2.5} />
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            if (balance <= 0) {
              onInsufficient();
              return;
            }
            setAutoPlay((v) => !v);
          }}
          className={`w-32 rounded-[4px] px-1 text-[10px] font-black leading-tight ${
            autoPlay
              ? 'bg-[#ff6a00] text-white'
              : 'border border-[#ff6a00] text-[#ff6a00] bg-transparent'
          }`}
        >
          {autoPlay ? (
            <>
              اللعب التلقائي
              <br />
              مفعّل
            </>
          ) : (
            <>
              تفعيل
              <br />
              اللعب التلقائي
            </>
          )}
        </button>
      </div>

      <div className="mt-2 flex gap-2">
        <div className="grid flex-1 grid-cols-3 gap-1.5">
          {PRESET_AMOUNTS.map((val) => (
            <button
              key={val}
              type="button"
              onClick={() => setAmountStr(String(val))}
              className="rounded-[4px] bg-[#26293c] py-2 text-[12px] font-bold text-white transition-colors hover:bg-[#2d304a] tabular-nums"
            >
              {val}
            </button>
          ))}
        </div>

        {canCashout ? (
          <button
            type="button"
            onClick={onCashOut}
            className="flex w-32 flex-col items-center justify-center rounded-[6px] bg-[#43e55b] text-[#0d0e1b] text-[15px] font-black leading-tight shadow-[0_4px_0_0_#2d9d3e] transition-all active:translate-y-1 active:shadow-none"
          >
            <span className="text-[10px] font-bold opacity-75">تحصيل الأرباح</span>
            <span className="tabular-nums">
              {(Number(myBet?.amount || 0) * liveMultiplier).toFixed(2)}
            </span>
          </button>
        ) : canQueue ? (
          <button
            type="button"
            onClick={() => {
              if (queuedAmount !== null) {
                setQueuedAmount(null);
                return;
              }
              const val = parseFloat(amountStr);
              if (!val || val < MIN_BET) return;
              if (balance < val) {
                onInsufficient();
                return;
              }
              setQueuedAmount(val);
            }}
            className={`flex w-32 flex-col items-center justify-center rounded-[6px] px-2 text-center text-[12px] font-black leading-tight transition-all active:translate-y-1 ${
              queuedAmount === null
                ? 'bg-[#ff6a00] text-white shadow-[0_4px_0_0_#b34b00]'
                : 'bg-[#26293c] text-[#ff6a00] border border-[#ff6a00]'
            }`}
          >
            {queuedAmount === null ? (
              <>
                رهان الجولة
                <br />
                التالية
              </>
            ) : (
              <>
                إلغاء
                <br />
                الحجز
              </>
            )}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onPlace(parseFloat(amountStr), getAutoVal())}
            disabled={!canBet}
            className="flex w-32 flex-col items-center justify-center rounded-[6px] bg-[#ff6a00] px-2 text-center text-[14px] font-black leading-tight text-white shadow-[0_4px_0_0_#b34b00] transition-all active:translate-y-1 active:shadow-none disabled:opacity-55 disabled:shadow-none"
          >
            {myBet ? (
              'تم الرهان'
            ) : (
              <>
                وضع
                <br />
                رهان
              </>
            )}
          </button>
        )}
      </div>

      <div className="mt-2 flex items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-[11px] font-semibold text-white/65 cursor-pointer">
          <input
            type="checkbox"
            checked={autoCashoutEnabled}
            onChange={(e) => setAutoCashoutEnabled(e.target.checked)}
            className="h-4 w-4 accent-[#ff6a00]"
          />
          تحصيل تلقائي
        </label>
        <div className="flex items-center gap-2">
          <input
            type="number"
            step="0.01"
            min="1.01"
            value={autoCashoutStr}
            onChange={(e) => setAutoCashoutStr(e.target.value)}
            disabled={!autoCashoutEnabled}
            className="h-8 w-20 rounded-[4px] bg-[#26293c] px-2 text-center text-[13px] font-bold text-white outline-none disabled:opacity-50 tabular-nums"
          />
          <span className="text-[13px] font-bold text-white/60">x</span>
        </div>
      </div>
    </div>
  );
};
