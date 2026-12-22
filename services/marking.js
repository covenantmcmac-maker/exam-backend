/** Rules for answers a person has to mark, shared by grading and reports. */
const TEXT_TYPES = ['short-answer', 'essay', 'fill-blank'];

const idOf = (value) => String(value?._id || value || '');

/** An essay with something written in it that no teacher has marked yet. */
function awaitsMarking(question, answer) {
  return question?.questionType === 'essay'
    && Boolean(answer?.textAnswer?.trim())
    && !answer.graded;
}

/** `exam.questions[].question` must be populated. */
function attemptAwaitsMarking(exam, attempt) {
  const questions = new Map(
    (exam.questions || [])
      .filter(ref => ref.question)
      .map(ref => [idOf(ref.question), ref.question])
  );
  return (attempt.answers || []).some(
    answer => awaitsMarking(questions.get(idOf(answer.question)), answer)
  );
}

/**
 * How each question went across the submitted attempts. A student "missed" a
 * question if they earned less than half its marks, including leaving it blank.
 * Essays nobody has marked yet are left out rather than counted as failures.
 */
function analyseQuestions(exam, attempts) {
  // Index each script once. Searching the answers again for every question
  // made large exams take too long to load.
  const scripts = attempts.map(attempt => {
    const byQuestion = new Map();
    for (const answer of attempt.answers || []) {
      const key = idOf(answer.question);
      if (!byQuestion.has(key)) byQuestion.set(key, answer);
    }
    return byQuestion;
  });

  return (exam.questions || [])
    .map((ref, index) => ({ ref, index }))
    .filter(({ ref }) => ref.question)
    .map(({ ref, index }) => {
      const question = ref.question;
      const questionId = idOf(question);
      const maxPoints = ref.points || question.points || 1;
      const isChoice = ['multiple-choice', 'true-false'].includes(question.questionType);
      const options = isChoice
        ? (question.options || []).map(o => ({ text: o.text, isCorrect: !!o.isCorrect, count: 0 }))
        : [];
      let total = 0;
      let missed = 0;
      let skipped = 0;
      let unmarked = 0;
      let share = 0;

      for (const byQuestion of scripts) {
        const answer = byQuestion.get(questionId);
        if (!answer) continue;
        if (awaitsMarking(question, answer)) {
          unmarked += 1;
          continue;
        }
        total += 1;
        const blank = isChoice
          ? !Number.isInteger(answer.selectedOption)
          : !answer.textAnswer?.trim();
        if (blank) skipped += 1;
        else if (options[answer.selectedOption]) options[answer.selectedOption].count += 1;
        const earned = Math.min(1, (answer.pointsEarned || 0) / maxPoints);
        share += earned;
        if (earned < 0.5) missed += 1;
      }

      return {
        questionId,
        number: index + 1,
        questionText: question.questionText,
        questionType: question.questionType,
        total,
        missed,
        skipped,
        unmarked,
        missedPercent: total ? Math.round((missed / total) * 100) : 0,
        averagePercent: total ? Math.round((share / total) * 100) : 0,
        options,
      };
    });
}

module.exports = { TEXT_TYPES, idOf, awaitsMarking, attemptAwaitsMarking, analyseQuestions };
