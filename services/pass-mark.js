/**
 * `settings.passingMarks` is a PERCENTAGE. Every screen and report must agree,
 * so the rule lives here. Rounding matches the whole-number score students see.
 */
const DEFAULT_PASS_PERCENT = 40;

function hasPassed(exam, percentage) {
  const passMark = exam?.settings?.passingMarks ?? DEFAULT_PASS_PERCENT;
  return Math.round(percentage || 0) >= passMark;
}

module.exports = { hasPassed };
