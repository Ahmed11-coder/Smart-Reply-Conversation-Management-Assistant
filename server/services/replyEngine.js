import { foldArabic, mentionsPhrase } from '../text.js';
import { isSellableColor, sellableColors } from './stock.js';

export const DEFAULT_CLOSING =
  'تحبي أحجزلك أنهي لون؟ ابعتيلي الاسم والعنوان ورقم الموبايل وأنا أثبتلك الأوردر ❤️';

const BASE_RANK = {
  full_details: 10,
  price_colors: 20,
  measurements: 30,
  availability: 40,
  ask_color: 50,
  request_details: 60,
  follow_up_soft: 70,
  follow_up_direct: 80,
  follow_up_wait: 70,
  ask_code: 10,
};

function formatPrice(price) {
  return `${Number(price).toLocaleString('en-US')} جنيه`;
}

function formatMeasure(value) {
  if (value == null) return null;
  const text = String(value).trim();
  if (!text) return null;
  if (text.includes('سم')) return text;
  if (/^\d+(\.\d+)?$/.test(text)) return `${text} سم`;
  return text;
}

function formatWeight(min, max) {
  if (min == null || max == null) return null;
  const left = Number(min);
  const right = Number(max);
  return `يناسب من ${left} إلى ${right} كيلو`;
}

function heading(product) {
  if (product.name && product.name !== product.code) return `${product.name} — ${product.code}`;
  return product.code;
}

function colorList(product) {
  return sellableColors(product).map((color) => color.name);
}

function prepare(product) {
  return {
    ...product,
    active: product.active !== false && product.found !== false,
    lengthText: formatMeasure(product.length),
    chestText: formatMeasure(product.chestWidth),
    weightText: formatWeight(product.weightMin, product.weightMax),
  };
}

function collectWarnings(products, unknownCodes, ambiguousCodes) {
  const warnings = [];
  for (const code of unknownCodes || []) warnings.push(`الكود ${code} مش موجود في الكتالوج.`);
  for (const code of ambiguousCodes || []) {
    warnings.push(`الكود ${code} مطابق لأكتر من منتج. اكتبي الكود كامل.`);
  }
  for (const product of products) {
    if (product.found === false) {
      warnings.push(`الكود ${product.code} مش موجود في آخر نسخة من الكتالوج.`);
      continue;
    }
    if (!product.active) warnings.push(`${product.code} غير نشط. متعرضهوش كأنه متاح.`);
    if (product.price == null) warnings.push(`سعر ${product.code} غير مسجل. متكتبيش سعر من عندك.`);
    if (!product.material) warnings.push(`خامة ${product.code} غير مسجلة.`);
    const partialWeight = (product.weightMin == null) !== (product.weightMax == null);
    if (partialWeight) warnings.push(`نطاق وزن ${product.code} ناقص، فمش هيظهر في الرد.`);
    if (product.active && sellableColors(product).length === 0) {
      warnings.push(`مفيش ألوان متاحة لـ ${product.code}. متقترحيش لون.`);
    }
  }
  return warnings;
}

function detailBlock(product) {
  if (product.found === false) return `${product.code}\nالكود ده مش متسجل في الكتالوج.`;
  const lines = [heading(product)];
  if (!product.active) {
    lines.push('المنتج ده غير متاح للبيع حاليًا.');
    return lines.join('\n');
  }
  lines.push(product.price == null ? 'السعر: هأكدلك عليه وأرجعلك.' : `السعر: ${formatPrice(product.price)}`);
  if (product.material) lines.push(`الخامة: ${product.material}`);
  if (product.lengthText) lines.push(`الطول: ${product.lengthText}`);
  if (product.chestText) lines.push(`عرض الصدر: ${product.chestText}`);
  if (product.weightText) lines.push(product.weightText);
  const colors = colorList(product);
  lines.push(colors.length ? `الألوان المتاحة: ${colors.join('، ')}` : 'الألوان المتاحة: هأكدلك المتاح وأرجعلك.');
  return lines.join('\n');
}

function priceBlock(product) {
  if (product.found === false) return `${product.code}: الكود مش متسجل.`;
  const lines = [heading(product)];
  if (!product.active) {
    lines.push('غير متاح للبيع حاليًا.');
    return lines.join('\n');
  }
  lines.push(product.price == null ? 'السعر: هأكدلك عليه وأرجعلك.' : `السعر: ${formatPrice(product.price)}`);
  const colors = colorList(product);
  lines.push(colors.length ? `الألوان المتاحة: ${colors.join('، ')}` : 'مفيش لون متاح حاليًا.');
  return lines.join('\n');
}

function measurementBlock(product) {
  const lines = [heading(product)];
  if (product.lengthText) lines.push(`الطول: ${product.lengthText}`);
  if (product.chestText) lines.push(`عرض الصدر: ${product.chestText}`);
  if (product.weightText) lines.push(product.weightText);
  return lines.length > 1 ? lines.join('\n') : null;
}

function withClosing(blocks, anyColor, emptyFallback) {
  const parts = ['أهلاً بحضرتك ❤️', '', blocks.filter(Boolean).join('\n\n')];
  if (anyColor) parts.push('', DEFAULT_CLOSING);
  else if (emptyFallback) parts.push('', emptyFallback);
  return parts.join('\n');
}

function findAskedColors(message, products) {
  const asked = [];
  for (const product of products) {
    for (const color of product.colors || []) {
      if (!mentionsPhrase(message, color.name)) continue;
      asked.push({
        product,
        name: color.name,
        sellable: product.active !== false && product.found !== false && isSellableColor(color),
      });
    }
  }
  return asked;
}

function availabilityBody(products, asked) {
  const lines = ['أهلاً بحضرتك ❤️', ''];
  for (const product of products) {
    if (product.found === false) {
      lines.push(`${product.code}: الكود مش متسجل عندنا.`);
      continue;
    }
    const label = heading(product);
    if (!product.active) {
      lines.push(`${label}: غير متاح للبيع حاليًا.`);
      continue;
    }
    const relevant = asked.filter((item) => item.product.code === product.code);
    for (const item of relevant) {
      lines.push(item.sellable ? `${item.name} متاح في ${label}.` : `${item.name} خلصان حاليًا في ${label}.`);
    }
    const colors = colorList(product);
    lines.push(colors.length ? `الألوان المتاحة لـ ${label}: ${colors.join('، ')}.` : `${label} خلصان حاليًا.`);
    lines.push('');
  }
  return lines.join('\n').trim();
}

function followUpSuggestions(products) {
  const available = products.filter((product) => product.active && product.found !== false && colorList(product).length);
  if (!available.length) {
    return [{
      kind: 'follow_up_wait',
      title: 'متابعة — خلصان',
      body: 'أهلاً بحضرتك ❤️\nالموديل خلصان حاليًا. تحبي أبلغك أول ما يتوفر تاني؟',
    }];
  }
  const list = available.map((product) => `${product.code}: ${colorList(product).join('، ')}`).join('\n');
  return [
    {
      kind: 'follow_up_soft',
      title: 'متابعة لطيفة',
      body: `أهلاً بحضرتك ❤️\nحابة أتابع معاكي، ولسه المتاح:\n${list}\nتحبي أحجز لون من دول؟`,
    },
    {
      kind: 'follow_up_direct',
      title: 'متابعة للحجز',
      body: `لو لسه مهتمة، ابعتيلي اللون والاسم والعنوان ورقم الموبايل وأثبتلك الأوردر ❤️\nالمتاح حاليًا:\n${list}`,
    },
  ];
}

function preferredKind(message) {
  const text = foldArabic(message);
  if (!text) return 'full_details';
  if (/مقاس|طول|عرض|وزن|قياس/.test(text)) return 'measurements';
  if (/متاح|موجود|خلص/.test(text)) return 'availability';
  if (/سعر|بكام|بكم/.test(text)) return 'price_colors';
  if (/لون/.test(text)) return 'ask_color';
  return 'full_details';
}

export function generateReplies({ products = [], latestMessage = '', unknownCodes = [], ambiguousCodes = [] } = {}) {
  const prepared = products.map(prepare);
  const warnings = collectWarnings(prepared, unknownCodes, ambiguousCodes);
  if (!prepared.length) {
    return {
      warnings: warnings.length ? warnings : ['مفيش كود منتج واضح في الرسالة.'],
      suggestions: [{
        kind: 'ask_code',
        title: 'طلب الكود',
        body: 'أهلاً بحضرتك ❤️\nابعتيلي كود المنتج المكتوب على الصورة وأنا أقولك السعر والألوان المتاحة.',
      }],
    };
  }

  const anyColor = prepared.some((product) => colorList(product).length);
  const suggestions = [];
  suggestions.push({
    kind: 'full_details',
    title: 'التفاصيل كاملة',
    body: withClosing(prepared.map(detailBlock), anyColor, 'تحبي أبلغك أول ما يتوفر لون؟'),
  });
  suggestions.push({
    kind: 'price_colors',
    title: 'السعر والألوان',
    body: withClosing(prepared.map(priceBlock), anyColor, 'هبلغك أول ما يتوفر لون ❤️'),
  });

  const measurementBlocks = prepared.map(measurementBlock).filter(Boolean);
  if (measurementBlocks.length) {
    suggestions.push({
      kind: 'measurements',
      title: 'المقاس والمقاسات',
      body: [
        'أهلاً بحضرتك ❤️',
        '',
        measurementBlocks.join('\n\n'),
        '',
        'لو المقاس مناسب، قوليلي اللون اللي تحبيه وأثبتلك الأوردر ❤️',
      ].join('\n'),
    });
  }

  const asked = findAskedColors(latestMessage, prepared);
  suggestions.push({
    kind: 'availability',
    title: 'التوفر',
    body: availabilityBody(prepared, asked),
  });

  const colorLines = prepared
    .filter((product) => colorList(product).length)
    .map((product) => `${product.code}: ${colorList(product).join('، ')}`);
  if (colorLines.length) {
    suggestions.push({
      kind: 'ask_color',
      title: 'سؤال عن اللون',
      body: ['أهلاً بحضرتك ❤️', '', 'الألوان المتاحة:', ...colorLines, '', DEFAULT_CLOSING].join('\n'),
    });
  }

  suggestions.push({
    kind: 'request_details',
    title: 'طلب بيانات الأوردر',
    body: 'تمام ❤️\nابعتيلي الاسم والعنوان بالتفصيل ورقم الموبايل عشان أثبت الأوردر.',
  });
  suggestions.push(...followUpSuggestions(prepared));

  const preferred = preferredKind(latestMessage);
  suggestions.sort((a, b) => {
    const rank = (kind) => (kind === preferred ? 0 : BASE_RANK[kind] ?? 90);
    return rank(a.kind) - rank(b.kind);
  });

  return { warnings, suggestions };
}
