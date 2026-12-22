import React, { useState, useEffect, useMemo } from 'react';
import { useParams, useNavigate, useSearchParams, useLocation, Navigate, Link } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import axios from 'axios';
import Header from '../components/Header';
import Footer from '../components/Footer';
import FloatingButtons from '../components/FloatingButtons';
import { AdLandingHeader } from '../components/AdLandingChrome';
import IndiaProgramRazorpayReserve from '../components/programs/IndiaProgramRazorpayReserve';
import { programInrListPrice, programInrOfferPrice } from '../lib/indiaProgramLanding';
import { shouldShowStrikethroughListPrice } from '../lib/effectiveOfferPricing';
import { setCheckoutSurface } from '../lib/checkoutSurfaceStorage';
import { resolveImageUrl } from '../lib/imageUtils';
import { renderMarkdown } from '../lib/renderMarkdown';
import ProgramExperienceMoment from '../components/ProgramExperienceMoment';
import { useCurrency } from '../context/CurrencyContext';
import { HEADING, SUBTITLE, BODY, GOLD, LABEL, CONTAINER, NARROW, WIDE, SECTION_PY } from '../lib/designTokens';
import {
  SoulfulWrittenCard,
  SoulfulUniformVideoCard,
  SoulfulTestimonialFull,
  templateTestimonialHasPhotos,
} from '../components/SoulfulTestimonialCard';
import { applyWrittenQuoteStyle } from '../lib/transformationsWrittenQuoteStyle';
import { Dialog, DialogContent } from '../components/ui/dialog';
import { useSeoPage } from '../context/SeoPageContext';
import { formatDateDdMonYyyy } from '../lib/utils';
import {
  buildProgramPageSections,
  isStandardProgramSection,
} from '../lib/programPageSections';
import { computeProgramHeroLayout, computeProgramCtaLayout } from '../lib/programHeroLayout';
import {
  websiteVisibleTierEntries,
  firstWebsiteVisibleTierIndex,
  resolveEnrollTierIndex,
} from '../lib/programTierVisibility';
import { catalogPayAsYouWishEnabled } from '../lib/payAsYouWish';
import MahalakshmiLandingPage, { MAHALAKSHMI_PROGRAM_ID } from './MahalakshmiLandingPage';
import AwrpIntroCallPage from './AwrpIntroCallPage';
import {
  AWRP_INTRO_LANDING_PATH,
  AWRP_INTRO_PROGRAM_ID,
  isAwrpIntroProgram,
} from '../lib/awrpIntroProgram';
const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

const ExpressInterestInline = ({ programId, programTitle, accent, variant = 'default' }) => {
  const [email, setEmail] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const hero = variant === 'hero';

  const handleSubmit = async () => {
    if (!email) return;
    try {
      await axios.post(`${API}/notify-me`, { email, program_id: programId, program_title: programTitle });
      setSubmitted(true);
    } catch {}
  };

  if (submitted) {
    return (
      <p
        className={hero ? 'text-xs font-medium leading-snug text-white/90' : 'text-green-600 text-sm font-medium'}
        data-testid="express-interest-success"
      >
        You&apos;ll be notified when enrollment opens!
      </p>
    );
  }

  if (!showForm) {
    return (
      <button
        data-testid="express-interest-btn"
        onClick={() => setShowForm(true)}
        className={
          hero
            ? 'bg-transparent px-0 py-1 text-left text-[9px] font-medium uppercase tracking-[0.2em] transition-opacity hover:opacity-90'
            : 'text-white px-10 py-3 text-xs tracking-[0.2em] uppercase transition-colors hover:opacity-90'
        }
        style={hero ? { color: accent } : { background: accent }}
      >
        Express your interest
      </button>
    );
  }

  return (
    <div className={`flex flex-col gap-3 ${hero ? 'w-full max-w-none items-stretch text-left' : 'items-center w-full max-w-md'}`} data-testid="express-interest-form">
      <p className={hero ? 'text-[10px] leading-snug text-white/75' : 'text-sm text-gray-600'}>
        Enter your email to get notified when enrollment opens
      </p>
      <div className={`flex gap-2 w-full ${hero ? 'flex-col sm:flex-row' : ''}`}>
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Your email"
          className={
            hero
              ? 'flex-1 border-0 border-b border-white/35 bg-transparent px-0 py-2 text-sm text-white placeholder:text-white/40 focus:border-white/70 focus:outline-none focus:ring-0'
              : 'flex-1 border border-gray-300 rounded-full px-4 py-2.5 text-sm focus:outline-none focus:border-blue-400'
          }
        />
        <button
          onClick={handleSubmit}
          data-testid="express-interest-submit"
          className={
            hero
              ? 'shrink-0 bg-transparent px-0 py-2 text-left text-[9px] font-medium uppercase tracking-[0.2em] transition-opacity hover:opacity-90'
              : 'text-white px-6 py-2.5 text-xs tracking-[0.15em] uppercase transition-colors hover:opacity-90 rounded-full'
          }
          style={hero ? { color: accent } : { background: accent }}
        >
          Submit
        </button>
      </div>
    </div>
  );
};

const applyStyle = (styleObj, defaults = {}) => {
  if (!styleObj || Object.keys(styleObj).length === 0) return defaults;
  return {
    ...defaults,
    ...(styleObj.font_family && { fontFamily: styleObj.font_family }),
    ...(styleObj.font_size && { fontSize: styleObj.font_size }),
    ...(styleObj.font_color && { color: styleObj.font_color }),
    ...(styleObj.font_weight && { fontWeight: styleObj.font_weight }),
    ...(styleObj.font_style && { fontStyle: styleObj.font_style }),
    ...(styleObj.text_align && { textAlign: styleObj.text_align }),
  };
};

function stripForMeta(htmlOrText) {
  if (!htmlOrText) return '';
  return String(htmlOrText)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 165);
}

/** YYYY-MM-DD → weekday, DD-Mon-YYYY; otherwise return as stored. */
function formatProgramDateDisplay(raw) {
  const t = String(raw || '').trim();
  if (!t) return '';
  const d = t.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
    const core = formatDateDdMonYyyy(d);
    if (!core) return t;
    const dt = new Date(`${d}T12:00:00`);
    if (Number.isNaN(dt.getTime())) return t;
    const wk = dt.toLocaleDateString('en-GB', { weekday: 'short' });
    return `${wk}, ${core}`;
  }
  return t;
}

export function ProgramDetailPage({ surface = 'website' } = {}) {
  const isIndiaRazorpay = surface === 'india-razorpay';
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const promoFromQuery = (searchParams.get('promo') || '').trim();
  const sourceDashboard = searchParams.get('source') === 'dashboard';
  const { setPageSeo, clearPageSeo } = useSeoPage();
  const {
    getPrice: ctxGetPrice,
    getOfferPrice: ctxGetOfferPrice,
    symbol: ctxSymbol,
  } = useCurrency();
  const symbol = isIndiaRazorpay ? '₹' : ctxSymbol;
  const getPrice = isIndiaRazorpay ? programInrListPrice : ctxGetPrice;
  const getOfferPrice = isIndiaRazorpay ? programInrOfferPrice : ctxGetOfferPrice;

  const enrollProgramQuery = (tierIdx) => {
    const q = new URLSearchParams();
    if (tierIdx !== undefined && tierIdx !== null && tierIdx !== '') q.set('tier', String(tierIdx));
    if (promoFromQuery) q.set('promo', promoFromQuery);
    if (sourceDashboard) q.set('source', 'dashboard');
    const s = q.toString();
    return s ? `?${s}` : '';
  };
  const [program, setProgram] = useState(null);
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState(null);
  const [testimonials, setTestimonials] = useState([]);
  const [currentTestimonial, setCurrentTestimonial] = useState(0);
  const [selectedTemplate, setSelectedTemplate] = useState(null);
  const [selectedEmbed, setSelectedEmbed]       = useState(null);
  const [lightboxImg, setLightboxImg] = useState(null);
  const [heroTierIdx, setHeroTierIdx] = useState(0);

  useEffect(() => {
    if (isIndiaRazorpay) setCheckoutSurface('india');
  }, [isIndiaRazorpay]);

  const goToCheckout = (tierIdx) => {
    if (tierIdx !== undefined && tierIdx !== null && tierIdx !== '') {
      setHeroTierIdx(tierIdx);
    }
    if (isIndiaRazorpay) {
      document.getElementById('india-razorpay-reserve')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (!program?.id) return;
    const ti = tierIdx !== undefined && tierIdx !== null && tierIdx !== '' ? tierIdx : heroTierIdx;
    navigate(`/enroll/program/${program.id}${enrollProgramQuery(ti)}`);
  };

  useEffect(() => {
    window.scrollTo(0, 0);
    loadData();
  }, [id]);

  useEffect(() => {
    if (!isIndiaRazorpay || loading) return;
    if (window.location.hash !== '#india-razorpay-reserve') return;
    const t = setTimeout(() => {
      document.getElementById('india-razorpay-reserve')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 400);
    return () => clearTimeout(t);
  }, [isIndiaRazorpay, loading, id]);

  /** Sync tier selection from enroll links (?tier=N) once program is loaded. */
  useEffect(() => {
    if (!program?.duration_tiers?.length) return;
    const t = searchParams.get('tier');
    setHeroTierIdx(resolveEnrollTierIndex(program, t));
  }, [program?.id, program?.duration_tiers, searchParams]);

  useEffect(() => {
    if (!program?.title) return;
    const desc = stripForMeta(program.description) || stripForMeta(program.category);
    setPageSeo({
      title: program.title,
      description: desc || undefined,
      ogImage: program.image ? resolveImageUrl(program.image) : undefined,
    });
    return () => clearPageSeo();
  }, [program, setPageSeo, clearPageSeo]);

  const loadData = async () => {
    try {
      const [progRes, settingsRes] = await Promise.all([
        axios.get(`${API}/programs/${id}`),
        axios.get(`${API}/settings`),
      ]);
      setProgram(progRes.data);
      setSettings(settingsRes.data);

      // Fetch by program_id AND by program_name (title match), then deduplicate
      const prog = progRes.data;
      const [byId, byName] = await Promise.all([
        axios.get(`${API}/testimonials?program_id=${id}&visible_only=true`),
        prog?.title
          ? axios.get(`${API}/testimonials?program_name=${encodeURIComponent(prog.title)}&visible_only=true`)
          : Promise.resolve({ data: [] }),
      ]);
      const seen = new Set();
      const merged = [...(byId.data || []), ...(byName.data || [])].filter(t => {
        if (seen.has(t.id)) return false;
        seen.add(t.id);
        return true;
      });
      // Ensure every card on this page always has program_name to display
      const enriched = merged.map(t => ({
        ...t,
        program_name: t.program_name || prog?.title || '',
      }));
      setTestimonials(enriched);
    } catch (e) { console.error(e); }
    setLoading(false);
  };

  const imgTestimonialsCount = testimonials.filter(t => t.image).length;
  const nextT = () => setCurrentTestimonial(p => (p + 1) % Math.max(imgTestimonialsCount, 1));
  const prevT = () => setCurrentTestimonial(p => (p - 1 + imgTestimonialsCount) % Math.max(imgTestimonialsCount, 1));

  // Auto-play carousel
  const [hoveredCard, setHoveredCard] = useState(null);
  useEffect(() => {
    if (imgTestimonialsCount <= 1) return;
    const timer = setInterval(() => nextT(), 5000);
    return () => clearInterval(timer);
  }, [imgTestimonialsCount, currentTestimonial]);

  const writtenQuoteStyle = useMemo(
    () => applyWrittenQuoteStyle(settings?.page_heroes?.transformations?.written_story_quote_style),
    [settings]
  );
  const websiteTierEntries = useMemo(() => websiteVisibleTierEntries(program), [program]);

  if (loading) {
    return (
      <>
        {isIndiaRazorpay ? <AdLandingHeader /> : <Header />}
        <div className="min-h-[70vh] flex items-center justify-center bg-[#1a1a1a]">
          <p className="text-gray-400 text-xs" style={BODY}>Loading program...</p>
        </div>
      </>
    );
  }
  if (!program) {
    return (
      <>
        {isIndiaRazorpay ? <AdLandingHeader /> : <Header />}
        <div className="min-h-[70vh] flex items-center justify-center bg-[#1a1a1a]">
          <div className="text-center px-6">
            <h2 className="text-white text-xl mb-4" style={{ ...HEADING, color: '#fff' }}>Program Not Found</h2>
            <p className="text-gray-400 text-sm mb-6">This program may have moved or is no longer available.</p>
            <button onClick={() => navigate('/')} className="text-white px-6 py-2 text-xs tracking-[0.2em] uppercase" style={{ background: GOLD }}>Back to Home</button>
          </div>
        </div>
        <Footer />
      </>
    );
  }

  // Same section structure for every program (global template + per-program content).
  const sections = buildProgramPageSections(program, settings);

  const heroScheduleItems = [];
  if (program.start_date && String(program.start_date).trim()) {
    heroScheduleItems.push({ key: 'sd', label: 'Starts', value: formatProgramDateDisplay(program.start_date) });
  }
  if (program.end_date && String(program.end_date).trim()) {
    heroScheduleItems.push({ key: 'ed', label: 'Ends', value: formatProgramDateDisplay(program.end_date) });
  }
  if (program.timing && String(program.timing).trim()) {
    const tz = program.time_zone ? ` · ${String(program.time_zone).trim()}` : '';
    heroScheduleItems.push({ key: 'tm', label: 'Time', value: `${String(program.timing).trim()}${tz}` });
  }

  const enrollmentDeadline = program.deadline_date || program.start_date;
  const enrollmentExpiredByDeadline = (() => {
    if (!enrollmentDeadline) return false;
    const t = new Date(enrollmentDeadline);
    return !Number.isNaN(t.getTime()) && t.getTime() < Date.now();
  })();

  /** True when signup is not available (deadline passed, toggle off, or status closed — same idea as Sacred Home upcoming). */
  const registrationClosed =
    enrollmentExpiredByDeadline ||
    program.enrollment_open === false ||
    String(program.enrollment_status || 'open').toLowerCase() === 'closed';

  const showHeroPrice =
    (program.show_pricing_on_card !== false || catalogPayAsYouWishEnabled(program)) &&
    !enrollmentExpiredByDeadline &&
    program.enrollment_open !== false &&
    String(program.enrollment_status || 'open').toLowerCase() !== 'closed';
  const websiteTiersLen = websiteTierEntries.length;
  const defaultWebsiteTier = firstWebsiteVisibleTierIndex(program);
  const tiersLen = websiteTiersLen;
  const heroPriceBase = tiersLen > 0 ? getPrice(program, defaultWebsiteTier) : getPrice(program);
  const heroPriceOffer = tiersLen > 0 ? getOfferPrice(program, defaultWebsiteTier) : getOfferPrice(program);
  const payWishEnabled = catalogPayAsYouWishEnabled(program);
  const heroHasAmount = payWishEnabled || heroPriceOffer > 0 || heroPriceBase > 0;

  const heroStart = heroScheduleItems.find((r) => r.key === 'sd');
  const heroEnd = heroScheduleItems.find((r) => r.key === 'ed');
  const heroTime = heroScheduleItems.find((r) => r.key === 'tm');
  const heroHasSchedule = !!(heroStart || heroEnd || heroTime);

  const detailEnrollStatus = registrationClosed
    ? 'closed'
    : program.enrollment_status || (program.enrollment_open !== false ? 'open' : 'closed');

  const {
    heroHasTiers,
    heroEnrollOpen,
    showHeroScheduleCol,
    showHeroActionCol,
    showHeroFooterRow,
    showHeroTierPricing,
  } = computeProgramHeroLayout({
    program,
    showHeroPrice,
    heroHasSchedule,
    tiersLen,
    heroHasAmount,
    detailEnrollStatus,
  });

  const { showCtaTiers, showCtaPricing } = computeProgramCtaLayout({
    program,
    showHeroPrice,
    tiersLen,
    detailEnrollStatus,
  });

  const SectionTitle = ({ children, style: extra }) => (
    <h2 className="text-center mb-4" style={applyStyle(extra || template.section_title_style, { ...HEADING, fontSize: '1.6rem' })}>{children}</h2>
  );
  const GoldLine = ({ type = 'section' }) => {
    const visKey = `${type}_line_visible`;
    const gapKey = `${type}_line_gap`;
    if (template[visKey] === false) return null;
    const gap = template[gapKey] || '10';
    return <div className="w-12 h-0.5 mx-auto" style={{ background: heroAccent, marginBottom: `${gap}px` }} />;
  };
  const SubtitleText = ({ children, style: extra }) => (
    <p className="text-center mb-8" style={applyStyle(extra || template.section_subtitle_style, { ...SUBTITLE })}>{children}</p>
  );
  const BodyText = ({ children, style: extra, className: cls = '' }) => (
    <p className={`whitespace-pre-wrap ${cls}`} style={applyStyle(extra || template.body_style, { ...BODY })} dangerouslySetInnerHTML={{ __html: renderMarkdown(children || '') }} />
  );

  const renderSection = (section, idx) => {
    const sType = section.section_type || 'custom';

    if (sType === 'document') return null;

    // Standard template sections always render so every program page matches.
    if (
      !isStandardProgramSection(sType)
      && !section.title
      && !section.subtitle
      && !section.body
      && !section.image_url
    ) {
      return null;
    }

    if (sType === 'journey' || (sType === 'custom' && !section.image_url)) {
      return (
        <section key={section.id || idx} data-testid={`section-${sType}`} className={`${SECTION_PY} bg-white`}>
          <div className={CONTAINER}><div className={NARROW}>
            {section.title ? <><SectionTitle style={section.title_style}>{section.title}</SectionTitle><GoldLine /></> : null}
            {section.subtitle && <SubtitleText style={section.subtitle_style}>{section.subtitle}</SubtitleText>}
            {section.body && <BodyText style={section.body_style} className="text-justify">{section.body}</BodyText>}
            {section.image_url && (
              <div className="mt-10 rounded-lg overflow-hidden">
                <img
                  src={resolveImageUrl(section.image_url)}
                  alt={section.title || 'Journey'}
                  className={`w-full ${section.image_fit === 'contain' ? '' : 'max-h-96'}`}
                  style={{ objectFit: section.image_fit || 'cover', objectPosition: section.image_position || 'center' }}
                  onError={(e) => { e.target.style.display = 'none'; }}
                />
              </div>
            )}
          </div></div>
        </section>
      );
    }

    if (sType === 'who_for') {
      const lines = section.body ? section.body.split('\n').filter(l => l.trim()) : [];
      return (
        <section key={section.id || idx} data-testid={`section-${sType}`} className={`${SECTION_PY} bg-[#f8f8f8]`}>
          <div className={CONTAINER}><div className={NARROW}>
            {section.title ? <><SectionTitle style={section.title_style}>{section.title}</SectionTitle><GoldLine /></> : null}
            {section.subtitle && <SubtitleText style={section.subtitle_style}>{section.subtitle}</SubtitleText>}
            {lines.length > 0 && (
              <div className="grid md:grid-cols-2 gap-x-16 gap-y-5 max-w-3xl mx-auto">
                {lines.map((line, i) => (
                  <div key={i} className="flex items-start gap-3">
                    <span className="mt-0.5 text-lg flex-shrink-0" style={{ color: heroAccent }}>&#10038;</span>
                    <p style={{ ...BODY }} dangerouslySetInnerHTML={{ __html: renderMarkdown(line.replace(/^[-•*]\s*/, '')) }} />
                  </div>
                ))}
              </div>
            )}
          </div></div>
        </section>
      );
    }

    if (sType === 'experience') {
      const globalExpImg = template.experience_image ? resolveImageUrl(template.experience_image) : '';
      const aboutPortrait = settings?.about_image ? resolveImageUrl(settings.about_image) : '';
      const sectionImg = section.image_url
        ? resolveImageUrl(section.image_url)
        : (globalExpImg || aboutPortrait);
      return (
        <ProgramExperienceMoment
          key={section.id || idx}
          section={section}
          accent={heroAccent}
          portraitUrl={sectionImg}
        />
      );
    }

    if (sType === 'why_now') {
      return (
        <section key={section.id || idx} data-testid={`section-${sType}`} className={`${SECTION_PY} bg-white`}>
          <div className={CONTAINER}><div className={NARROW}>
            {section.title ? <><SectionTitle style={section.title_style}>{section.title}</SectionTitle><GoldLine /></> : null}
            {section.subtitle && <SubtitleText style={section.subtitle_style}>{section.subtitle}</SubtitleText>}
            {section.body && <BodyText style={section.body_style} className="text-justify">{section.body}</BodyText>}
            {section.image_url && (
              <div className="mt-10 rounded-lg overflow-hidden">
                <img
                  src={resolveImageUrl(section.image_url)}
                  alt={section.title}
                  className={`w-full ${section.image_fit === 'contain' ? '' : 'max-h-96'}`}
                  style={{ objectFit: section.image_fit || 'cover', objectPosition: section.image_position || 'center' }}
                  onError={(e) => { e.target.style.display = 'none'; }}
                />
              </div>
            )}
          </div></div>
        </section>
      );
    }

    if (section.image_url?.trim()) {
      const imgLeft = idx % 2 === 0;
      return (
        <section key={section.id || idx} data-testid={`section-${idx}`} className={`${SECTION_PY} ${idx % 2 === 0 ? 'bg-white' : 'bg-[#f8f8f8]'}`}>
          <div className={CONTAINER}><div className={WIDE}>
            {section.title && <><SectionTitle style={section.title_style}>{section.title}</SectionTitle><GoldLine /></>}
            {section.subtitle && <SubtitleText style={section.subtitle_style}>{section.subtitle}</SubtitleText>}
            <div className="grid md:grid-cols-2 gap-12 items-center">
              <div className={imgLeft ? 'order-1' : 'order-1 md:order-2'}>
                <img src={resolveImageUrl(section.image_url)} alt={section.title} className="w-full rounded-lg" style={{ objectFit: section.image_fit || 'cover', objectPosition: section.image_position || 'center' }} onError={(e) => { e.target.style.display = 'none'; }} />
              </div>
              <div className={imgLeft ? 'order-2' : 'order-2 md:order-1'}>
                <BodyText style={section.body_style}>{section.body}</BodyText>
              </div>
            </div>
          </div></div>
        </section>
      );
    }

    return (
      <section key={section.id || idx} data-testid={`section-${idx}`} className={`${SECTION_PY} ${idx % 2 === 0 ? 'bg-white' : 'bg-[#f8f8f8]'}`}>
        <div className={CONTAINER}><div className={NARROW}>
          {section.title && <><SectionTitle style={section.title_style}>{section.title}</SectionTitle><GoldLine /></>}
          {section.subtitle && <SubtitleText style={section.subtitle_style}>{section.subtitle}</SubtitleText>}
          {section.body && <BodyText style={section.body_style} className="text-justify">{section.body}</BodyText>}
        </div></div>
      </section>
    );
  };

  // Unified program template — one template controls all program detail pages
  const template = settings?.page_heroes?.program_template || {};
  const heroAccent = template.accent_color || GOLD;
  const heroBg = template.hero_bg || '#1a1a1a';

  // Global pricing style
  const globalPricingStyle = {
    fontFamily: settings?.pricing_font || 'Cinzel, Georgia, serif',
    color: settings?.pricing_color || heroAccent,
    fontWeight: parseInt(settings?.pricing_weight || '700'),
  };

  return (
    <div className="min-h-screen" data-testid={isIndiaRazorpay ? 'india-program-landing-full' : 'program-detail-page'}>
      {isIndiaRazorpay ? <AdLandingHeader /> : <Header />}

      {/* HERO — title centered; schedule & single-tier price bottom-left; duration tiers stacked bottom-right when tier UI is on */}
      <section
        data-testid="program-hero"
        className="relative flex min-h-[52vh] flex-col px-5 pb-6 pt-20 md:min-h-[58vh] md:px-10 md:pb-8"
        style={{ background: template.hero_image ? 'transparent' : `linear-gradient(180deg, ${heroBg} 0%, ${heroBg}dd 50%, ${heroBg} 100%)` }}
      >
        {template.hero_image && <div className="absolute inset-0" style={{ backgroundImage: `url(${resolveImageUrl(template.hero_image)})`, backgroundSize: 'cover', backgroundPosition: 'center' }} />}
        {template.hero_image && <div className="absolute inset-0" style={{ background: '#000', opacity: (template.overlay_opacity || 70) / 100 }} />}
        <div className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center text-center">
          <div className="translate-y-5 md:translate-y-9">
            <h1 data-testid="program-title" className="mb-4 max-w-4xl text-white" style={applyStyle(template.title_style, { ...HEADING, color: '#fff', fontSize: 'clamp(1.8rem, 4vw, 3rem)', fontVariant: 'small-caps', letterSpacing: '0.05em', lineHeight: 1.3 })}>
              {program.title}
            </h1>
            <p className="mb-6" style={applyStyle(template.subtitle_style, { ...LABEL, color: heroAccent })}>{program.category || 'FLAGSHIP PROGRAM'}</p>
            {template.hero_line_visible !== false && <div className="mx-auto w-14 h-0.5" style={{ background: heroAccent, marginTop: `${template.hero_line_gap || '10'}px` }} />}
          </div>
        </div>

        {showHeroFooterRow ? (
          <div
            className="relative z-10 mt-auto flex w-full flex-col gap-6 pt-6 lg:flex-row lg:items-end lg:justify-between lg:gap-10"
            data-testid="program-hero-footer-row"
          >
            {showHeroScheduleCol ? (
              <div
                className="w-full max-w-xl self-start text-left lg:max-w-md"
                data-testid="program-hero-schedule-price"
              >
                <div className="flex flex-col gap-3.5">
                  {heroStart && (
                    <p className="flex flex-wrap items-baseline gap-x-2 text-sm font-normal leading-snug text-white/85 [text-wrap:balance] md:text-base">
                      <span className="shrink-0 text-[9px] font-medium uppercase tracking-[0.2em]" style={{ color: heroAccent }}>{heroStart.label}:</span>
                      <span>{heroStart.value}</span>
                    </p>
                  )}
                  {heroEnd && (
                    <p className="flex flex-wrap items-baseline gap-x-2 text-sm font-normal leading-snug text-white/85 [text-wrap:balance] md:text-base">
                      <span className="shrink-0 text-[9px] font-medium uppercase tracking-[0.2em]" style={{ color: heroAccent }}>{heroEnd.label}:</span>
                      <span>{heroEnd.value}</span>
                    </p>
                  )}
                  {heroTime && (
                    <p className="flex flex-wrap items-baseline gap-x-2 text-sm font-normal leading-snug text-white/85 [text-wrap:balance] md:text-base">
                      <span className="shrink-0 text-[9px] font-medium uppercase tracking-[0.2em]" style={{ color: heroAccent }}>{heroTime.label}:</span>
                      <span>{heroTime.value}</span>
                    </p>
                  )}
                  {showCtaPricing && heroHasAmount && !heroHasTiers && (
                    <div>
                      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm leading-snug md:text-base">
                        <span className="shrink-0 text-[9px] font-medium uppercase tracking-[0.2em]" style={{ color: heroAccent }}>Investment:</span>
                        {payWishEnabled ? (
                          <>
                            <span className="text-lg font-semibold md:text-xl" style={{ ...globalPricingStyle, color: heroAccent, opacity: 0.9 }}>
                              Pay as you wish
                            </span>
                            <span className="text-xs text-white/50 md:text-sm">Choose your contribution at checkout</span>
                          </>
                        ) : heroPriceOffer > 0 ? (
                          <>
                            <span
                              className="text-lg font-semibold tabular-nums md:text-xl"
                              style={{ ...globalPricingStyle, color: heroAccent, opacity: 0.9 }}
                            >
                              {symbol} {heroPriceOffer.toLocaleString()}
                            </span>
                            {heroPriceBase > heroPriceOffer && (
                              <span className="text-xs text-white/32 line-through md:text-sm">
                                {symbol} {heroPriceBase.toLocaleString()}
                              </span>
                            )}
                          </>
                        ) : (
                          <span
                            className="text-lg font-semibold tabular-nums md:text-xl"
                            style={{ ...globalPricingStyle, color: heroAccent, opacity: 0.9 }}
                          >
                            {symbol} {heroPriceBase.toLocaleString()}
                          </span>
                        )}
                      </p>
                      {tiersLen > 1 && (
                        <p className="mt-1.5 max-w-[18rem] text-[10px] leading-snug text-white/35">Starting price for the first option — all tiers below</p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ) : null}

            {showHeroActionCol ? (
              <div
                className="flex w-full max-w-[min(100%,28rem)] flex-col gap-3 self-end text-right"
                data-testid="program-hero-tier-dock"
              >
                {heroEnrollOpen && (
                  <div className="mb-1 flex w-full justify-end" data-testid="program-hero-tier-dock-title">
                    <button
                      type="button"
                      data-testid="hero-enroll-btn"
                      onClick={() => goToCheckout(heroTierIdx)}
                      className="rounded-sm px-5 py-2.5 text-[11px] font-bold uppercase tracking-[0.18em] text-white shadow-md transition-opacity hover:opacity-90 md:text-xs md:tracking-[0.2em]"
                      style={{ background: heroAccent }}
                    >
                      {isIndiaRazorpay ? 'BOOK NOW' : 'ENROLL NOW'}
                    </button>
                  </div>
                )}
                {heroHasTiers && websiteTierEntries.map(({ tier, catalogIndex: tIdx }) => {
                  const isAnnual =
                    tier.label?.toLowerCase().includes('annual') ||
                    tier.label?.toLowerCase().includes('year') ||
                    tier.duration_unit === 'year';
                  if (isAnnual) return null;

                  const tierPrice = getPrice(program, tIdx);
                  const tierOffer = getOfferPrice(program, tIdx);
                  return (
                    <div
                      key={tIdx}
                      className="flex w-full flex-wrap items-baseline justify-end gap-x-2 gap-y-1 text-sm font-normal leading-snug text-white/85 [text-wrap:balance] md:flex-nowrap md:text-base"
                    >
                      <span className="shrink-0 text-[9px] font-medium uppercase tracking-[0.2em]" style={{ color: heroAccent }}>
                        {tier.label}:
                      </span>
                      {payWishEnabled && showHeroTierPricing ? (
                        <>
                          <span className="shrink-0 text-base font-semibold md:text-lg" style={{ ...globalPricingStyle, color: heroAccent }}>
                            Pay as you wish
                          </span>
                          <span className="shrink-0 text-xs text-white/50">Choose at checkout</span>
                          <button
                            type="button"
                            data-testid={`hero-tier-${tIdx}`}
                            onClick={() => goToCheckout(tIdx)}
                            className="shrink-0 text-[9px] font-medium uppercase tracking-[0.2em] transition-opacity hover:opacity-90"
                            style={{ color: heroAccent, background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
                          >
                            SELECT
                          </button>
                        </>
                      ) : showHeroTierPricing && tierOffer > 0 ? (
                        <>
                          <span className="shrink-0 text-base font-semibold tabular-nums md:text-lg" style={{ ...globalPricingStyle, color: heroAccent }}>
                            {symbol} {tierOffer.toLocaleString()}
                          </span>
                          {tierPrice > tierOffer && (
                            <span className="shrink-0 text-xs text-white/45 line-through md:text-sm">
                              {symbol} {tierPrice.toLocaleString()}
                            </span>
                          )}
                          <button
                            type="button"
                            data-testid={`hero-tier-${tIdx}`}
                            onClick={() => goToCheckout(tIdx)}
                            className="shrink-0 text-[9px] font-medium uppercase tracking-[0.2em] transition-opacity hover:opacity-90"
                            style={{ color: heroAccent, background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
                          >
                            SELECT
                          </button>
                        </>
                      ) : showHeroTierPricing && tierPrice > 0 ? (
                        <>
                          <span className="shrink-0 text-base font-semibold tabular-nums md:text-lg" style={{ ...globalPricingStyle, color: heroAccent }}>
                            {symbol} {tierPrice.toLocaleString()}
                          </span>
                          <button
                            type="button"
                            data-testid={`hero-tier-${tIdx}`}
                            onClick={() => goToCheckout(tIdx)}
                            className="shrink-0 text-[9px] font-medium uppercase tracking-[0.2em] transition-opacity hover:opacity-90"
                            style={{ color: heroAccent, background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
                          >
                            SELECT
                          </button>
                        </>
                      ) : showHeroTierPricing ? (
                        <>
                          <span className="min-w-0 text-[10px] italic text-white/70 md:text-xs">Contact for customised pricing</span>
                          <button
                            type="button"
                            data-testid={`hero-tier-${tIdx}`}
                            onClick={() => {
                              setHeroTierIdx(tIdx);
                              navigate(`/contact?program=${program.id}&title=${encodeURIComponent(program.title)}&tier=${tier.label}`);
                            }}
                            className="shrink-0 text-[9px] font-medium uppercase tracking-[0.2em] transition-opacity hover:opacity-90"
                            style={{ color: heroAccent, background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
                          >
                            CONTACT US
                          </button>
                        </>
                      ) : heroEnrollOpen ? (
                        <button
                          type="button"
                          data-testid={`hero-tier-${tIdx}`}
                          onClick={() => goToCheckout(tIdx)}
                          className="shrink-0 text-[9px] font-medium uppercase tracking-[0.2em] transition-opacity hover:opacity-90"
                          style={{ color: heroAccent, background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
                        >
                          SELECT
                        </button>
                      ) : null}
                    </div>
                  );
                })}
                {!heroEnrollOpen && (
                  <div className="flex flex-col items-end pt-2" data-testid="hero-express-interest">
                    <ExpressInterestInline variant="hero" programId={program.id} programTitle={program.title} accent={heroAccent} />
                  </div>
                )}
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      {sections.map((section, idx) => renderSection(section, idx))}

      {/* CTA */}
      <section className={`${SECTION_PY} bg-white`} data-testid="cta-section">
        <div className={CONTAINER}>
          <div className="max-w-3xl mx-auto text-center">
            <GoldLine type="cta" />

            {showCtaTiers && (
              <div data-testid="duration-tiers" className="max-w-3xl mx-auto mb-10">
                {showCtaPricing ? (
                  <div className={`grid gap-4 ${websiteTiersLen === 3 ? 'sm:grid-cols-3' : websiteTiersLen === 2 ? 'sm:grid-cols-2' : 'max-w-xs mx-auto'}`}>
                    {websiteTierEntries.map(({ tier, catalogIndex: tIdx }) => {
                      const isAnnual = tier.label?.toLowerCase().includes('annual') || tier.label?.toLowerCase().includes('year') || tier.duration_unit === 'year';
                      const tierPrice = getPrice(program, tIdx);
                      const tierOffer = getOfferPrice(program, tIdx);
                      const showContact = isAnnual && tierPrice === 0;
                      return (
                        <div key={tIdx} data-testid={`tier-${tIdx}`}
                          className="border border-gray-200 hover:border-[#D4AF37] rounded-lg p-5 transition-all duration-300 cursor-pointer group hover:shadow-md"
                          onClick={() => showContact ? navigate(`/contact?program=${program.id}&title=${encodeURIComponent(program.title)}&tier=${tier.label}`) : goToCheckout(tIdx)}>
                          <p className="text-sm font-medium text-gray-900 transition-colors mb-2" style={{ fontFamily: "'Lato', sans-serif" }}>{tier.label}</p>
                          {showContact ? (
                            <div><p className="text-gray-400 text-[10px] mb-3">Contact for customised pricing</p>
                              <span className="inline-block text-white text-[10px] py-2 px-6 tracking-[0.15em] uppercase" style={{ background: heroAccent }}>Contact Us</span></div>
                          ) : payWishEnabled ? (
                            <div><div className="mb-3">
                              <p className="text-base font-semibold text-emerald-700">Pay as you wish</p>
                              <p className="text-[10px] text-gray-500 mt-1">Choose your contribution at checkout</p>
                            </div><span className="inline-block bg-gray-900 text-white text-[10px] py-2 px-6 tracking-[0.15em] uppercase transition-colors">Select</span></div>
                          ) : (
                            <div><div className="mb-3">
                              {tierOffer > 0 ? (<><p className="text-base font-semibold" style={{ ...globalPricingStyle, fontSize: '1rem' }}>{symbol} {tierOffer.toLocaleString()}</p>{shouldShowStrikethroughListPrice(tierPrice, tierOffer) && <p className="text-[10px] text-gray-400 line-through">{symbol} {tierPrice.toLocaleString()}</p>}</>) : tierPrice > 0 ? (<p className="text-base font-semibold" style={{ ...globalPricingStyle, fontSize: '1rem' }}>{symbol} {tierPrice.toLocaleString()}</p>) : (<p className="text-xs text-gray-400 italic">Contact for customised pricing</p>)}
                            </div><span className="inline-block bg-gray-900 text-white text-[10px] py-2 px-6 tracking-[0.15em] uppercase transition-colors">Select</span></div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  /* Pricing invisible — show tier labels + Enroll/Interest based on status */
                  <div className="text-center">
                    {!registrationClosed ? (
                      <div className="flex gap-3 justify-center mb-6">
                        {websiteTierEntries.map(({ tier, catalogIndex: tIdx }) => (
                          <button
                            key={tIdx}
                            type="button"
                            onClick={() => setHeroTierIdx(tIdx)}
                            className="px-4 py-2 border rounded-full text-sm transition-all duration-200"
                            style={heroTierIdx === tIdx
                              ? { background: heroAccent, color: '#fff', borderColor: heroAccent, fontWeight: 600 }
                              : { background: '#fff', color: '#444', borderColor: '#d1d5db' }
                            }
                          >
                            {tier.label}
                          </button>
                        ))}
                      </div>
                    ) : null}
                    {detailEnrollStatus === 'open' ? (
                      <button
                        data-testid="enroll-btn-no-price"
                        onClick={() => goToCheckout(heroTierIdx)}
                        className="text-white px-10 py-3 text-xs tracking-[0.2em] uppercase transition-colors hover:opacity-90"
                        style={{ background: heroAccent }}
                      >
                        Book Now
                      </button>
                    ) : (
                      <ExpressInterestInline programId={program.id} programTitle={program.title} accent={heroAccent} />
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Regular pricing when no tiers */}
            {showCtaPricing && websiteTiersLen === 0 && (
              <div className="mb-10" data-testid="regular-pricing">
                <div className="max-w-xs mx-auto text-center">
                  {(() => {
                    const basePrice = getPrice(program);
                    const offerP = getOfferPrice(program);
                    const pricingStyle = { ...globalPricingStyle, color: heroAccent };
                    if (payWishEnabled) {
                      return (
                        <div className="mb-4">
                          <p className="text-2xl font-semibold text-emerald-700">Pay as you wish</p>
                          <p className="text-sm text-gray-500 mt-1">Choose your contribution at checkout</p>
                        </div>
                      );
                    }
                    return offerP > 0 ? (
                      <div className="mb-4">
                        <p className="text-2xl font-semibold" style={pricingStyle}>{symbol} {offerP.toLocaleString()}</p>
                        {shouldShowStrikethroughListPrice(basePrice, offerP) && (
                          <p className="text-sm text-gray-400 line-through mt-1">{symbol} {basePrice.toLocaleString()}</p>
                        )}
                        {program.offer_text && <p className="text-xs mt-2 px-3 py-1 rounded-full inline-block" style={{ background: heroAccent + '15', color: heroAccent }}>{program.offer_text}</p>}
                      </div>
                    ) : basePrice > 0 ? (
                      <div className="mb-4">
                        <p className="text-2xl font-semibold" style={pricingStyle}>{symbol} {basePrice.toLocaleString()}</p>
                      </div>
                    ) : null;
                  })()}
                </div>
              </div>
            )}

            <div className="flex flex-col items-center gap-4 justify-center">
              {(() => {
                const hasTiers = websiteTiersLen > 0;

                // No purchase pricing on page — still show Enroll Now if enrollment is open
                if (!showCtaPricing) {
                  if (heroEnrollOpen) {
                    return hasTiers ? null : ( // tiers block above already shows the button
                      <button
                        data-testid="enroll-btn-no-price-solo"
                        onClick={() => goToCheckout()}
                        className="text-white px-10 py-3 text-xs tracking-[0.2em] uppercase transition-colors hover:opacity-90"
                        style={{ background: heroAccent }}
                      >
                        Book Now
                      </button>
                    );
                  }
                  return hasTiers ? null : <ExpressInterestInline programId={program.id} programTitle={program.title} accent={heroAccent} />;
                }

                // Prices shown and enrollment allows checkout → Enroll Now; else interest (e.g. coming_soon)
                if (detailEnrollStatus === 'open') {
                  return (
                    <button data-testid="enroll-btn" onClick={() => goToCheckout()}
                      className="text-white px-10 py-3 text-xs tracking-[0.2em] uppercase transition-colors hover:opacity-90" style={{ background: heroAccent }}>{isIndiaRazorpay ? 'Book Now' : 'Enroll Now'}</button>
                  );
                }
                return <ExpressInterestInline programId={program.id} programTitle={program.title} accent={heroAccent} />;
              })()}
            </div>
          </div>
        </div>
      </section>

      {isIndiaRazorpay && (
        <IndiaProgramRazorpayReserve
          program={program}
          tierIndex={heroTierIdx}
          onTierIndexChange={setHeroTierIdx}
          accent={heroAccent}
        />
      )}

      {testimonials.filter(t => t.type === 'template' || (t.type === 'video' && (t.video_url || t.videoId))).length > 0 && (() => {
        const rawCards = testimonials.filter(t =>
          t.type === 'template' || (t.type === 'video' && (t.video_url || t.videoId))
        );
        const videoGroup = rawCards.filter((c) => c.type === 'video');
        const writtenGroup = rawCards.filter((c) => c.type === 'template');
        const writtenWithPic = writtenGroup.filter((t) => templateTestimonialHasPhotos(t));
        const writtenWithoutPic = writtenGroup.filter((t) => !templateTestimonialHasPhotos(t));
        const allCards = [...writtenWithPic, ...writtenWithoutPic, ...videoGroup];
        const CARD_W  = 300;
        const CARD_GAP = 20;
        const times = Math.ceil(10 / Math.max(allCards.length, 1));
        const loopCards = Array.from({ length: times * 2 }, (_, rep) =>
          allCards.map((c, i) => ({ ...c, _key: `${rep}-${i}` }))
        ).flat();
        const trackWidth = allCards.length * (CARD_W + CARD_GAP);
        const duration   = Math.max(20, allCards.length * 5);

        return (
          <section className="py-10 md:py-12" data-testid="testimonials-section"
            style={{ background: 'linear-gradient(180deg, #f5f4f8 0%, #eceaf1 40%, #f5f4f8 100%)' }}>
            <div className="container mx-auto px-4 max-w-7xl">
              <h2 className="text-center mb-6 md:mb-8"
                style={applyStyle(template.testimonial_title_style, { ...HEADING, color: heroAccent, fontStyle: 'italic', fontSize: '1.6rem' })}>
                What People Are Saying
              </h2>
            </div>

            <style>{`
              @keyframes progTestimonialMarquee {
                from { transform: translateX(0); }
                to   { transform: translateX(-${trackWidth + CARD_GAP}px); }
              }
              .prog-marquee-track {
                display: flex;
                gap: ${CARD_GAP}px;
                width: max-content;
                animation: progTestimonialMarquee ${duration}s linear infinite;
              }
              .prog-marquee-wrap:hover .prog-marquee-track {
                animation-play-state: paused;
              }
            `}</style>
            <div className="prog-marquee-wrap overflow-hidden"
              style={{
                maskImage: 'linear-gradient(to right, transparent 0%, black 6%, black 94%, transparent 100%)',
                WebkitMaskImage: 'linear-gradient(to right, transparent 0%, black 6%, black 94%, transparent 100%)',
              }}>
              <div className="prog-marquee-track items-stretch">
                {loopCards.map(t => (
                  <div
                    key={t._key}
                    className="flex items-center justify-center"
                    style={{ width: CARD_W, flexShrink: 0, alignSelf: 'stretch' }}>
                    {t.type === 'video'
                      ? <SoulfulUniformVideoCard testimonial={t} footerCentered compactProgram
                          quoteStyle={writtenQuoteStyle}
                          onPlay={(embedUrl, platform) => setSelectedEmbed({ embedUrl, platform })}
                          onOpen={url => window.open(url, '_blank')}
                        />
                      : (
                          <SoulfulWrittenCard
                            testimonial={t}
                            uniform
                            footerCentered
                            compactProgram
                            quoteStyle={writtenQuoteStyle}
                            onClick={() => setSelectedTemplate(t)}
                          />
                        )
                    }
                  </div>
                ))}
              </div>
            </div>

            {/* Full story modal */}
            <Dialog open={!!selectedTemplate} onOpenChange={() => setSelectedTemplate(null)}>
              <DialogContent
                className="max-w-3xl max-h-[90vh] flex flex-col gap-0 p-0 overflow-hidden rounded-2xl"
                style={{ border: '1px solid rgba(123,104,238,0.15)' }}>
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                  {selectedTemplate && (
                    <SoulfulTestimonialFull testimonial={selectedTemplate} quoteStyle={writtenQuoteStyle} />
                  )}
                </div>
              </DialogContent>
            </Dialog>

            {/* Video embed modal */}
            <Dialog open={!!selectedEmbed} onOpenChange={() => setSelectedEmbed(null)}>
              <DialogContent className="max-w-4xl p-0 overflow-hidden bg-black rounded-2xl">
                {selectedEmbed && (
                  <div className="relative"
                    style={{ paddingBottom: selectedEmbed.platform === 'instagram' ? '120%' : '56.25%' }}>
                    <iframe className="absolute inset-0 w-full h-full"
                      src={selectedEmbed.embedUrl} title="Video testimonial" frameBorder="0"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                      allowFullScreen
                      sandbox="allow-scripts allow-same-origin allow-popups allow-presentation allow-forms" />
                  </div>
                )}
              </DialogContent>
            </Dialog>
          </section>
        );
      })()}

      {/* Testimonial Lightbox — dark overlay, full image */}
      {lightboxImg && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center" data-testid="program-testimonial-lightbox"
          onClick={() => setLightboxImg(null)}
          style={{ background: 'rgba(0,0,0,0.85)' }}>
          <button onClick={() => setLightboxImg(null)}
            className="absolute top-6 right-6 w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors z-50"
            data-testid="lightbox-close">
            <span className="text-white text-xl font-light">&times;</span>
          </button>
          <img src={lightboxImg} alt="Testimonial"
            className="max-w-[90vw] max-h-[90vh] object-contain rounded-2xl"
            style={{ boxShadow: '0 25px 60px rgba(0,0,0,0.5)' }}
            onClick={(e) => e.stopPropagation()} />
        </div>
      )}

      <Footer />
      {!isIndiaRazorpay && <FloatingButtons />}
    </div>
  );
}

export default function ProgramDetailRoute() {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const isIndiaProgramPath = location.pathname.startsWith('/india/program/');
  const [indiaGate, setIndiaGate] = useState(isIndiaProgramPath ? 'loading' : 'ready');
  const [indiaLoadError, setIndiaLoadError] = useState('');

  const mahalakshmi = id === MAHALAKSHMI_PROGRAM_ID;
  const knownIntro = Boolean(AWRP_INTRO_PROGRAM_ID && id === AWRP_INTRO_PROGRAM_ID);
  const [useIntroLanding, setUseIntroLanding] = useState(
    knownIntro ? true : (mahalakshmi ? false : null),
  );

  useEffect(() => {
    if (!isIndiaProgramPath) return undefined;
    let cancelled = false;
    (async () => {
      setIndiaGate('loading');
      setIndiaLoadError('');
      try {
        const { data: prog } = await axios.get(`${API}/programs/${id}`);
        if (cancelled) return;
        if (isAwrpIntroProgram(prog)) {
          navigate('/india/awrp-intro-call', { replace: true });
          return;
        }
        if (prog.id === MAHALAKSHMI_PROGRAM_ID) {
          navigate('/india/shri-mahalakshmi-akshaya-samriddhi', { replace: true });
          return;
        }
        const dedicated = String(prog.link || '').trim().split('?')[0];
        if (
          dedicated.startsWith('/india/')
          && !dedicated.startsWith('/india/program/')
          && dedicated !== '/india/program'
        ) {
          navigate(dedicated, { replace: true });
          return;
        }
        setIndiaGate('ready');
      } catch (err) {
        if (!cancelled) {
          setIndiaLoadError(err.response?.data?.detail || 'Could not load this program.');
          setIndiaGate('error');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, isIndiaProgramPath, navigate]);

  useEffect(() => {
    if (isIndiaProgramPath || mahalakshmi || knownIntro) return undefined;
    let cancelled = false;
    axios
      .get(`${API}/programs/${id}`)
      .then((r) => {
        if (!cancelled) setUseIntroLanding(isAwrpIntroProgram(r.data));
      })
      .catch(() => {
        if (!cancelled) setUseIntroLanding(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id, mahalakshmi, knownIntro, isIndiaProgramPath]);

  if (isIndiaProgramPath) {
    if (indiaGate === 'loading') {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#1a1a1a]">
          <Loader2 className="animate-spin text-[#D4AF37]" size={32} aria-label="Loading" />
        </div>
      );
    }
    if (indiaGate === 'error') {
      return (
        <div className="min-h-screen bg-[#faf7f2] px-6 py-20 text-center">
          <p className="text-red-700 mb-4">{indiaLoadError || 'Program not found.'}</p>
          <Link to="/programs" className="text-sm underline text-gray-700">
            Back to programs
          </Link>
        </div>
      );
    }
    return <ProgramDetailPage surface="india-razorpay" />;
  }

  if (mahalakshmi) return <MahalakshmiLandingPage surface="website" />;
  if (id === AWRP_INTRO_PROGRAM_ID) {
    return <Navigate to={AWRP_INTRO_LANDING_PATH} replace />;
  }
  if (useIntroLanding === true) return <AwrpIntroCallPage surface="website" />;
  if (useIntroLanding === null) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#faf7f2]">
        <p style={BODY}>Loading…</p>
      </div>
    );
  }
  return <ProgramDetailPage surface="website" />;
}
