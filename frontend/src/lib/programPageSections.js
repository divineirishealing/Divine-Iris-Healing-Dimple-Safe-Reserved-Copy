/** Matches backend DEFAULT_SECTION_TEMPLATE — one layout for every program page. */
export const DEFAULT_PROGRAM_SECTION_TEMPLATE = [
  { id: 'journey', section_type: 'journey', default_title: 'The Journey', default_subtitle: '', order: 0, is_enabled: true },
  { id: 'who_for', section_type: 'who_for', default_title: 'Who It Is For?', default_subtitle: 'A Sacred Invitation for those who resonate', order: 1, is_enabled: true },
  { id: 'experience', section_type: 'experience', default_title: 'Your Experience', default_subtitle: '', order: 2, is_enabled: true },
  { id: 'why_now', section_type: 'why_now', default_title: 'Why You Need This Now?', default_subtitle: '', order: 3, is_enabled: true },
];

export const STANDARD_PROGRAM_SECTION_TYPES = new Set([
  'journey',
  'who_for',
  'experience',
  'why_now',
]);

function pickSectionField(value, defaultValue) {
  if (value != null && String(value).trim() !== '') return value;
  return defaultValue || '';
}

function isDocumentSection(section) {
  return section?.section_type === 'document' || section?.id === 'doc_main';
}

function normalizeCustomSection(section) {
  return {
    id: section.id || `custom_${section.order ?? 'x'}`,
    section_type: 'custom',
    title: section.title || '',
    subtitle: section.subtitle || '',
    body: String(section.body || '').trim(),
    image_url: section.image_url || '',
    image_fit: section.image_fit || 'contain',
    image_position: section.image_position || 'center top',
    title_style: section.title_style,
    subtitle_style: section.subtitle_style,
    body_style: section.body_style,
    is_enabled: section.is_enabled !== false,
    order: Number(section.order ?? 50),
  };
}

function mergeCustomProgramSections(standardSections, programSections) {
  const usedIds = new Set(standardSections.map((s) => s.id));
  const extras = (programSections || [])
    .filter((s) => s && s.is_enabled !== false && !isDocumentSection(s))
    .filter((s) => s.section_type === 'custom' && !usedIds.has(s.id))
    .filter((s) => s.title || s.subtitle || s.body || s.image_url)
    .map(normalizeCustomSection)
    .sort((a, b) => (a.order || 0) - (b.order || 0));

  if (!extras.length) return standardSections;

  const merged = [...standardSections];
  for (const ex of extras) {
    const idx = merged.findIndex((s) => (s.order ?? 0) > (ex.order ?? 0));
    if (idx === -1) merged.push(ex);
    else merged.splice(idx, 0, ex);
  }
  return merged;
}

/**
 * Build the same section list for every program detail page from the global template.
 * Per-program content fills each slot; optional custom sections merge by `order`.
 */
export function buildProgramPageSections(program, settings) {
  const sectionTemplate = settings?.program_section_template?.length
    ? settings.program_section_template
    : DEFAULT_PROGRAM_SECTION_TEMPLATE;

  const allProgramSections = program?.content_sections || [];
  const programSections = allProgramSections.filter(
    (s) => s.is_enabled !== false && !isDocumentSection(s),
  );

  const standard = sectionTemplate
    .filter((tpl) => tpl.is_enabled !== false && STANDARD_PROGRAM_SECTION_TYPES.has(tpl.section_type))
    .sort((a, b) => (a.order || 0) - (b.order || 0))
    .map((tpl) => {
      const match = allProgramSections.find(
        (s) => s.id === tpl.id || s.section_type === tpl.section_type,
      ) || {};

      const title = pickSectionField(match.title, tpl.default_title);
      const subtitle = pickSectionField(match.subtitle, tpl.default_subtitle);
      let body = String(match.body || '').trim();
      if (!body && tpl.section_type === 'journey') {
        body = String(program?.description || '').trim();
      }

      return {
        id: tpl.id || tpl.section_type,
        section_type: tpl.section_type,
        title,
        subtitle,
        body,
        image_url: match.image_url || '',
        image_fit: match.image_fit || 'contain',
        image_position: match.image_position || 'center top',
        title_style: match.title_style,
        subtitle_style: match.subtitle_style,
        body_style: match.body_style,
        is_enabled: match.is_enabled !== false,
        order: tpl.order,
      };
    })
    .filter((s) => s.is_enabled !== false);

  return mergeCustomProgramSections(standard, programSections);
}

export function isStandardProgramSection(sectionType) {
  return STANDARD_PROGRAM_SECTION_TYPES.has(sectionType);
}
