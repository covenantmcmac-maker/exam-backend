import React, { useEffect, useMemo, useState } from 'react';
import {
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { Button, Card, ErrorNote, Field, Loading } from '../../components/ui';
import { useDialog } from '../../components/Dialog';
import { questionsApi } from '../../api/endpoints';
import { imageUrl } from '../../api/types';
import { API_BASE_URL } from '../../config';
import { radius, spacing } from '../../theme';
import { useColors } from '../../context/ThemeContext';
import type { Colors } from '../../theme';
import type { QuestionType } from '../../api/types';
import type { UploadableFile } from '../../api/client';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';

type Props = NativeStackScreenProps<RootStackParamList, 'QuestionEditor'>;

const TYPES: { value: QuestionType; label: string }[] = [
  { value: 'multiple-choice', label: 'Multiple choice' },
  { value: 'true-false', label: 'True / False' },
  { value: 'short-answer', label: 'Short answer' },
  { value: 'fill-blank', label: 'Fill blank' },
  { value: 'essay', label: 'Essay' },
];

const DIFFICULTIES = ['easy', 'medium', 'hard'] as const;

export default function QuestionEditorScreen({ route, navigation }: Props) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const dialog = useDialog();
  const questionId = route.params?.questionId;
  const isEdit = !!questionId;

  const [text, setText] = useState('');
  const [type, setType] = useState<QuestionType>('multiple-choice');
  const [options, setOptions] = useState<string[]>(['', '', '', '']);
  const [correctIndex, setCorrectIndex] = useState(0);
  const [correctAnswer, setCorrectAnswer] = useState('');
  const [points, setPoints] = useState('1');
  const [difficulty, setDifficulty] = useState<(typeof DIFFICULTIES)[number]>('medium');
  const [subject, setSubject] = useState('');
  const [explanation, setExplanation] = useState('');

  /** Local file:// URI of an image the teacher picked but hasn't uploaded yet. */
  const [imageUri, setImageUri] = useState<string | null>(null);
  /** Uploaded image URL (server path like /uploads/abc.jpg) stored on the question. */
  const [imagePath, setImagePath] = useState<string | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);

  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    navigation.setOptions({ title: isEdit ? 'Edit question' : 'New question' });
  }, [isEdit, navigation]);

  // The API has no "get one question" route, so pull the list and pick it out.
  useEffect(() => {
    if (!questionId) return;
    let cancelled = false;

    (async () => {
      try {
        const res = await questionsApi.list();
        const q = res.questions.find((x) => x._id === questionId);
        if (!q || cancelled) return;
        setText(q.questionText);
        setType(q.questionType);
        setPoints(String(q.points ?? 1));
        setDifficulty((q.difficulty as (typeof DIFFICULTIES)[number]) || 'medium');
        setSubject(q.subject || '');
        setExplanation(q.explanation || '');
        setImagePath(q.image || null);
        setCorrectAnswer(q.correctAnswer || '');
        if (q.options?.length) {
          setOptions(q.options.map((o) => o.text));
          const idx = q.options.findIndex((o) => o.isCorrect);
          setCorrectIndex(idx >= 0 ? idx : 0);
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load question.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [questionId]);

  // True/false is just a fixed two-option multiple choice.
  useEffect(() => {
    if (type === 'true-false') {
      setOptions(['True', 'False']);
      setCorrectIndex((i) => (i > 1 ? 0 : i));
    } else if (type === 'multiple-choice' && options.length < 3) {
      setOptions(['', '', '', '']);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type]);

  const isChoice = type === 'multiple-choice' || type === 'true-false';

  const setOption = (i: number, value: string) =>
    setOptions((prev) => prev.map((o, idx) => (idx === i ? value : o)));

  const pickImage = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.8,
      });
      if (result.canceled || !result.assets?.[0]) return;
      setImageUri(result.assets[0].uri);
      // A freshly picked image replaces any previously uploaded URL.
      setImagePath(null);
      setError(null);
    } catch (e) {
      void dialog.notify(
        'Could not pick image',
        e instanceof Error ? e.message : 'The image picker failed.'
      );
    }
  };

  const uploadPickedImage = async () => {
    if (!imageUri) return;
    setUploadingImage(true);
    setError(null);
    try {
      const file: UploadableFile =
        Platform.OS === 'web'
          ? new File(
              [await (await fetch(imageUri)).blob()],
              'question-image.jpg',
              { type: 'image/jpeg' }
            )
          : { uri: imageUri, name: 'question-image.jpg', type: 'image/jpeg' };
      const res = await questionsApi.uploadImage(file);
      setImagePath(res.url);
      setImageUri(null);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Image upload failed. Please try again.'
      );
    } finally {
      setUploadingImage(false);
    }
  };

  const removeImage = () => {
    setImageUri(null);
    setImagePath(null);
    setError(null);
  };

  const save = async () => {
    if (!text.trim()) {
      setError('Enter the question text.');
      return;
    }

    let payload: Record<string, unknown> = {
      questionText: text.trim(),
      questionType: type,
      points: parseInt(points, 10) || 1,
      difficulty,
      subject: subject.trim(),
      explanation: explanation.trim(),
      image: imagePath || undefined,
    };

    if (isChoice) {
      const filled = options.map((o) => o.trim());
      const usable = filled.filter((o) => o !== '');
      if (usable.length < 2) {
        setError('Provide at least two options.');
        return;
      }
      if (!filled[correctIndex]) {
        setError('Mark which option is correct.');
        return;
      }
      payload.options = filled
        .map((o, i) => ({ text: o, isCorrect: i === correctIndex }))
        .filter((o) => o.text !== '');
      payload.correctAnswer = String.fromCharCode(65 + correctIndex);
    } else {
      if (type !== 'essay' && !correctAnswer.trim()) {
        setError('Enter the expected answer.');
        return;
      }
      payload.options = [];
      payload.correctAnswer = correctAnswer.trim();
    }

    setSaving(true);
    setError(null);
    try {
      if (isEdit) await questionsApi.update(questionId!, payload as never);
      else await questionsApi.create(payload as never);
      navigation.goBack();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save question.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <Loading />;

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <ErrorNote message={error} />

        <Card>
          <Text style={styles.section}>Question</Text>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="Type your question…"
            placeholderTextColor={colors.textLight}
            multiline
            style={styles.questionInput}
            textAlignVertical="top"
          />

          <Text style={styles.label}>Type</Text>
          <View style={styles.chipWrap}>
            {TYPES.map((t) => {
              const active = type === t.value;
              return (
                <Pressable
                  key={t.value}
                  onPress={() => setType(t.value)}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {t.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Card>

        <Card>
          <Text style={styles.section}>Image (optional)</Text>
          {imageUri || imagePath ? (
            <View style={styles.imageCard}>
              <Image
                source={{
                  uri: imageUri ?? imagePath!,
                }}
                style={styles.imagePreview}
              />
              <View style={styles.imageControls}>
                {imageUri && (
                  <Button
                    title="Upload image"
                    variant="ghost"
                    size="sm"
                    loading={uploadingImage}
                    onPress={uploadPickedImage}
                  />
                )}
                {imagePath && !imageUri && (
                  <Button
                    title="Remove"
                    variant="ghost"
                    size="sm"
                    onPress={removeImage}
                  />
                )}
                <Button
                  title="Change image"
                  variant="ghost"
                  size="sm"
                  onPress={pickImage}
                />
              </View>
            </View>
          ) : (
            <Button
              title="Add image"
              variant="ghost"
              size="sm"
              onPress={pickImage}
            />
          )}
          <Text style={styles.hint}>
            JPG, PNG, WebP or GIF (max 5 MB). Uploaded when you save the question.
          </Text>
        </Card>

        <Card>
          <Text style={styles.section}>{isChoice ? 'Options' : 'Answer'}</Text>

          {isChoice ? (
            <>
              <Text style={styles.hint}>Tap the circle to mark the correct answer.</Text>
              {options.map((o, i) => {
                const correct = correctIndex === i;
                return (
                  <View key={i} style={styles.optionRow}>
                    <Pressable
                      onPress={() => setCorrectIndex(i)}
                      style={[styles.radio, correct && styles.radioOn]}
                    >
                      {correct && <View style={styles.radioDot} />}
                    </Pressable>
                    <TextInput
                      value={o}
                      onChangeText={(v) => setOption(i, v)}
                      placeholder={`Option ${String.fromCharCode(65 + i)}`}
                      placeholderTextColor={colors.textLight}
                      editable={type !== 'true-false'}
                      style={[styles.optionInput, correct && styles.optionInputOn]}
                    />
                  </View>
                );
              })}

              {type === 'multiple-choice' && options.length < 6 && (
                <Button
                  title="+ Add option"
                  variant="ghost"
                  size="sm"
                  style={{ marginTop: spacing.sm, alignSelf: 'flex-start' }}
                  onPress={() => setOptions((prev) => [...prev, ''])}
                />
              )}
            </>
          ) : type === 'essay' ? (
            <Text style={styles.hint}>
              Essay answers are graded manually from the exam results screen.
            </Text>
          ) : (
            <Field
              label="Expected answer"
              value={correctAnswer}
              onChangeText={setCorrectAnswer}
              placeholder="Exact answer (case-insensitive)"
            />
          )}
        </Card>

        <Card>
          <Text style={styles.section}>Details</Text>
          <View style={styles.detailRow}>
            <Field
              label="Points"
              value={points}
              onChangeText={setPoints}
              keyboardType="number-pad"
              style={{ textAlign: 'center' }}
            />
            <Field
              label="Subject"
              value={subject}
              onChangeText={setSubject}
              placeholder="Mathematics"
            />
          </View>

          <Text style={styles.label}>Difficulty</Text>
          <View style={styles.chipWrap}>
            {DIFFICULTIES.map((d) => {
              const active = difficulty === d;
              return (
                <Pressable
                  key={d}
                  onPress={() => setDifficulty(d)}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{d}</Text>
                </Pressable>
              );
            })}
          </View>

          <Field
            label="Explanation (optional)"
            value={explanation}
            onChangeText={setExplanation}
            placeholder="Shown after grading"
            multiline
            style={{ minHeight: 70, textAlignVertical: 'top' }}
          />
        </Card>

        <Button
          title={isEdit ? 'Save changes' : 'Add question'}
          onPress={save}
          loading={saving}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  scroll: { padding: spacing.lg, paddingBottom: spacing.xxl },
  section: { fontSize: 16, fontWeight: '700', color: colors.text, marginBottom: spacing.md },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textMuted,
    marginBottom: spacing.sm,
    marginTop: spacing.sm,
  },
  hint: { fontSize: 13, color: colors.textMuted, marginBottom: spacing.md },
  questionInput: {
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.lg,
    fontSize: 16,
    color: colors.text,
    minHeight: 92,
  },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 13, color: colors.textMuted, fontWeight: '600', textTransform: 'capitalize' },
  chipTextActive: { color: colors.white },
  optionRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.md },
  radio: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOn: { borderColor: colors.success },
  radioDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: colors.success },
  optionInput: {
    flex: 1,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 11,
    fontSize: 15,
    color: colors.text,
  },
  optionInputOn: { borderColor: colors.success, backgroundColor: colors.successLight },
  detailRow: { flexDirection: 'row', gap: spacing.md },

  imageCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  imagePreview: {
    width: 120,
    height: 90,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bg,
  },
  imageControls: { flexDirection: 'row', gap: spacing.sm, flex: 1 },
});
