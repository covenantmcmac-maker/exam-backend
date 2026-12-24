const router = require('express').Router();
const Business = require('../models/Business');
const { auth, authorize } = require('../middleware/auth');
const { PLATFORMS, toLink } = require('../services/social-links');

const MONTH_MS = 30 * 24 * 60 * 60 * 1000;
const PHOTO = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+=*)$/;
const MAX_PHOTO_CHARS = 400000;

/** Accepts 0803..., +234803... or 234803... */
function toWhatsappNumber(input) {
  let digits = String(input || '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) digits = `234${digits.slice(1)}`;
  return /^[1-9]\d{9,14}$/.test(digits) ? digits : null;
}

const linksOf = (b) => Object.fromEntries(
  Object.keys(PLATFORMS).filter(key => b.links?.[key]).map(key => [key, b.links[key]])
);
const hasContact = (b) => !!b.whatsapp || Object.keys(linksOf(b)).length > 0;
const NO_CONTACT = 'Add a WhatsApp number or at least one link';

const live = () => ({ isActive: true, expiresAt: { $gt: new Date() } });

/** What the app receives. View and tap counts are for the admin only. */
function present(b, isAdmin) {
  return {
    _id: b._id,
    name: b.name,
    description: b.description,
    category: b.category,
    whatsapp: b.whatsapp || '',
    links: linksOf(b),
    featured: b.featured,
    photoPath: b.photoVersion ? `/api/businesses/${b._id}/photo?v=${b.photoVersion}` : null,
    ...(isAdmin
      ? { isActive: b.isActive, expiresAt: b.expiresAt, views: b.views || 0, taps: b.taps || 0 }
      : {})
  };
}

const countViews = (ids) => Business.updateMany({ _id: { $in: ids } }, { $inc: { views: 1 } });

/** Validates the editable fields; returns { error } or { fields }. */
function readFields(body, { creating }) {
  const fields = {};
  const text = (key, max) => {
    if (body[key] === undefined) return null;
    const value = String(body[key]).trim();
    if (value.length > max) return `${key} must be ${max} characters or fewer`;
    fields[key] = value;
    return null;
  };
  const error = text('name', 80) || text('description', 300) || text('category', 40);
  if (error) return { error };
  if ((creating || body.name !== undefined) && !fields.name) return { error: 'Enter the business name' };
  if (body.whatsapp !== undefined) {
    const given = String(body.whatsapp || '').trim();
    fields.whatsapp = given ? toWhatsappNumber(given) : '';
    if (fields.whatsapp === null) return { error: 'Enter a valid WhatsApp number' };
  }
  // When sent, `links` replaces the whole set; blank ones are removed.
  if (body.links !== undefined) {
    fields.links = {};
    for (const [key, { label }] of Object.entries(PLATFORMS)) {
      const given = String(body.links?.[key] || '').trim();
      if (!given) continue;
      const link = toLink(key, given);
      if (!link) return { error: `Enter a valid ${label} ${key === 'website' ? 'address' : 'user name or link'}` };
      fields.links[key] = link;
    }
  }
  for (const key of ['featured', 'isActive']) {
    if (typeof body[key] === 'boolean') fields[key] = body[key];
  }
  if (body.photo) {
    if (typeof body.photo !== 'string' || body.photo.length > MAX_PHOTO_CHARS || !PHOTO.test(body.photo)) {
      return { error: 'Use a smaller JPG, PNG or WebP photo' };
    }
    fields.photo = body.photo;
    fields.photoVersion = Date.now();
  }
  return { fields };
}

const validMonths = (m) => Number.isInteger(m) && m >= 1 && m <= 12;

const route = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (error) {
    // Mongoose throws this for an id that is not an id at all.
    if (error.name === 'CastError') return res.status(404).json({ message: 'Business not found' });
    console.error('Business error:', error);
    res.status(500).json({ message: 'Something went wrong with the Marketplace' });
  }
};

router.get('/', auth, route(async (req, res) => {
  const isAdmin = req.user.role === 'admin';
  const list = await Business.find(isAdmin ? {} : live())
    .select('-photo')
    .sort({ featured: -1, createdAt: -1 })
    .lean();
  if (!isAdmin && list.length) await countViews(list.map(b => b._id));
  res.json({ businesses: list.map(b => present(b, isAdmin)) });
}));

// Featured businesses for the home screen, shuffled so none is always first.
// Views are counted by /:id/view, once a card has actually been on screen.
router.get('/featured', auth, route(async (req, res) => {
  const list = await Business.find({ ...live(), featured: true }).select('-photo').lean();
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  const businesses = list.map(b => present(b, false));
  // `business` keeps already-open older versions of the website working.
  res.json({ businesses, business: businesses[0] || null });
}));

// No login: an <img> cannot send one, and these are adverts.
router.get('/:id/photo', route(async (req, res) => {
  const business = await Business.findById(req.params.id);
  const match = business?.photo && PHOTO.exec(business.photo);
  if (!match) return res.status(404).end();
  res.set('Cache-Control', 'public, max-age=86400');
  res.set('X-Content-Type-Options', 'nosniff');
  res.type(match[1]).send(Buffer.from(match[2], 'base64'));
}));

router.post('/:id/view', auth, route(async (req, res) => {
  if (req.user.role !== 'admin') await countViews([req.params.id]);
  res.status(204).end();
}));

router.post('/:id/tap', auth, route(async (req, res) => {
  if (req.user.role !== 'admin') {
    await Business.updateMany({ _id: req.params.id }, { $inc: { taps: 1 } });
  }
  res.status(204).end();
}));

router.post('/', auth, authorize('admin'), route(async (req, res) => {
  const { error, fields } = readFields(req.body, { creating: true });
  if (error) return res.status(400).json({ message: error });
  if (!hasContact(fields)) return res.status(400).json({ message: NO_CONTACT });
  const months = req.body.months ?? 1;
  if (!validMonths(months)) return res.status(400).json({ message: 'Choose 1 to 12 months' });
  const business = await Business.create({ ...fields, expiresAt: new Date(Date.now() + months * MONTH_MS) });
  res.status(201).json({ business: present(business, true) });
}));

router.patch('/:id', auth, authorize('admin'), route(async (req, res) => {
  const business = await Business.findById(req.params.id);
  if (!business) return res.status(404).json({ message: 'Business not found' });
  const { error, fields } = readFields(req.body, { creating: false });
  if (error) return res.status(400).json({ message: error });
  Object.assign(business, fields);
  if (!hasContact(business)) return res.status(400).json({ message: NO_CONTACT });
  const { renewMonths } = req.body;
  if (renewMonths !== undefined) {
    if (!validMonths(renewMonths)) return res.status(400).json({ message: 'Choose 1 to 12 months' });
    // Renewing early keeps the days already paid for.
    const from = Math.max(Date.now(), new Date(business.expiresAt).getTime());
    business.expiresAt = new Date(from + renewMonths * MONTH_MS);
  }
  await business.save();
  res.json({ business: present(business, true) });
}));

router.delete('/:id', auth, authorize('admin'), route(async (req, res) => {
  await Business.deleteMany({ _id: req.params.id });
  res.json({ message: 'Business removed' });
}));

module.exports = router;
