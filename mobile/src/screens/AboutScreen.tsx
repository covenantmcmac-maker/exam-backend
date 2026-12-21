import React, { useMemo } from 'react';
import { Image, Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Card } from '../components/ui';
import { spacing } from '../theme';
import { useColors } from '../context/ThemeContext';
import type { Colors } from '../theme';

const ABOUT_APP =
  "MAC Multimedia Exams is an online examination and practice platform built to make tests easier to set, take and mark, on a phone or a computer. Students can join a teacher's exam with an access code, practise with past questions, and see their results and review their answers when these are enabled. Teachers can build a question bank, create exams, mark essay answers and see which questions students found hardest, while safe mode helps to discourage cheating.";

const ABOUT_DEVELOPER = [
  'Akintunde Covenant Oluwatimilehin, popularly known as MAC, is a Nigerian creative entrepreneur, hypeman, graphic designer, software developer, multimedia creative and Community Health Science student with a passion for innovation, entertainment, technology and leadership. He is the founder and CEO of MAC Multimedia, a growing creative and digital solutions brand with interests spanning graphic design, website design, software development, photography, videography, phone repairs, event organisation and entertainment.',
  'In the entertainment industry, he is particularly known for his work as a hypeman, bringing energy and engagement to events. He also has a passion for music mixing and DJing, and released his first mixtape in September 2024 across several digital streaming platforms.',
  'His interest in technology extends into software development and digital product creation. He independently developed MAC Multimedia Exams and the ACHSSN Departmental Election Portal, a platform for student authentication and departmental voting. Both reflect his interest in practical solutions to real-world challenges.',
  'Covenant is pursuing a Bachelor in Community Health Science (BCHS) at Lead City University, Ibadan, under the Faculty of Basic Medical and Health Sciences. He also serves in the Community Health Department as Assistant Primary Health Care (PHC) Coordinator and Preceptor, contributing to departmental coordination, practical training, student development and community health education. His other interests include academic research, public health, institutional development, media communication and student engagement.',
  'A versatile individual, Covenant embodies multidisciplinary creativity and entrepreneurship. He is committed to continuous learning, building sustainable businesses and creating meaningful impact.',
];

const ACKNOWLEDGEMENTS =
  'Covenant is deeply grateful to his parents, Pastor and Mrs. Akintunde; to Lead City University; to Dr. Francis Balogun, Head of the Community Health Department; and to the staff of the department. He also appreciates his best friend, Sotubo Precious, and his friends Kuke Joshua, Ayansola David and Odubola David.';

const LINKS = [
  { label: 'WhatsApp: +234 810 631 8820', url: 'https://wa.me/2348106318820' },
  { label: 'Email: covenantmcmac@gmail.com', url: 'mailto:covenantmcmac@gmail.com' },
  { label: 'X: @AkintundeMac', url: 'https://x.com/AkintundeMac' },
  { label: 'TikTok: @mcmacvibes', url: 'https://www.tiktok.com/@mcmacvibes' },
];

export default function AboutScreen() {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <Card>
          <Text style={styles.heading}>About MAC Multimedia Exams</Text>
          <Text style={styles.body}>{ABOUT_APP}</Text>
        </Card>

        <Card>
          <Text style={styles.heading}>About the developer</Text>
          <View style={styles.identity}>
            <Image
              source={require('../../assets/developer.jpg')}
              style={styles.photo}
              accessibilityLabel="Photo of Akintunde Covenant Oluwatimilehin"
            />
            <Text style={styles.name}>Akintunde Covenant Oluwatimilehin</Text>
            <Text style={styles.role}>Founder &amp; Developer</Text>
          </View>
          {ABOUT_DEVELOPER.map((paragraph, i) => (
            <Text key={i} style={styles.body}>
              {paragraph}
            </Text>
          ))}
          <Text style={styles.motto}>
            “Think creatively. Build strategically. Lead purposefully. Innovate continuously.”
          </Text>
        </Card>

        <Card>
          <Text style={styles.heading}>Acknowledgements</Text>
          <Text style={styles.body}>{ACKNOWLEDGEMENTS}</Text>
        </Card>

        <Card>
          <Text style={styles.heading}>Get in touch</Text>
          {LINKS.map((link) => (
            <Button
              key={link.url}
              title={link.label}
              variant="ghost"
              onPress={() => void Linking.openURL(link.url)}
            />
          ))}
        </Card>

        <Text style={styles.copyright}>© 2026 MAC Multimedia. All rights reserved.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.bg },
    scroll: { padding: spacing.lg, paddingBottom: spacing.xxl },
    heading: { fontSize: 18, fontWeight: '800', color: colors.text, marginBottom: spacing.md },
    body: { fontSize: 15, lineHeight: 23, color: colors.text, marginBottom: spacing.md },
    identity: { alignItems: 'center', marginBottom: spacing.lg },
    photo: { width: 160, height: 160, borderRadius: 80, marginBottom: spacing.md },
    name: { fontSize: 18, fontWeight: '800', color: colors.text, textAlign: 'center' },
    role: { fontSize: 14, color: colors.textMuted, marginTop: 2 },
    motto: { fontSize: 15, fontStyle: 'italic', color: colors.primary, textAlign: 'center' },
    copyright: { fontSize: 12, color: colors.textMuted, textAlign: 'center', marginTop: spacing.md },
  });
