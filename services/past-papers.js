/**
 * Questions in a paper listed under Past Questions also belong in the Past
 * Question bank (which is what the daily quiz draws from).
 */
const Question = require('../models/Question');
const Exam = require('../models/Exam');

const isListed = (exam) => exam.source === 'past' && !!exam.settings?.isPublished;

/** Adds a listed paper's questions to the bank. Returns how many were added. */
async function addToPastBank(exam) {
  if (!isListed(exam)) return 0;
  const ids = (exam.questions || []).map(q => q.question?._id || q.question).filter(Boolean);
  if (!ids.length) return 0;
  const found = await Question.find({ _id: { $in: ids }, isPastQuestion: { $ne: true } })
    .select('creator originalCreator pastQuestionYear')
    .lean();
  for (const q of found) {
    const update = { isPastQuestion: true, movedToPastAt: new Date() };
    if (!q.originalCreator) update.originalCreator = q.creator;
    if (!q.pastQuestionYear && exam.year) update.pastQuestionYear = exam.year;
    await Question.updateMany({ _id: q._id }, { $set: update });
  }
  return found.length;
}

/** For papers listed before this rule existed. Safe to run on every start. */
async function backfillPastBank({ log = () => {} } = {}) {
  const papers = await Exam.find({ source: 'past' }).lean();
  let added = 0;
  for (const paper of papers) added += await addToPastBank(paper);
  log(`✅ Past paper backfill complete: ${added} question(s) added to Past Questions.`);
  return added;
}

/** Never fails the request that saved the paper; the next start retries. */
const tryAddToPastBank = (exam) =>
  addToPastBank(exam).catch(error => console.error('Past bank sync failed:', error));

module.exports = { addToPastBank: tryAddToPastBank, backfillPastBank };
