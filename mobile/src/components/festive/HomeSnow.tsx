import React from 'react';
import { useIsFocused } from '@react-navigation/native';
import { getSeason } from '../../utils/season';
import Falling from './Falling';

/** Light snowfall at Christmas, only while the home screen is the one showing. */
export default function HomeSnow() {
  const focused = useIsFocused();
  return focused && getSeason()?.kind === 'christmas' ? <Falling kind="snow" /> : null;
}
