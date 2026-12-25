import Svg, { Path } from 'react-native-svg';
import { ICON_PATHS, type IconName } from './icon-paths';
import { useLocale } from './locale';
import { color, size as sizes } from './theme';

/** Drawn pointing forward, so Arabic turns them around. Every other icon stays as drawn. */
const DIRECTIONAL: ReadonlySet<IconName> = new Set(['arrow', 'next']);

interface IconProps {
  name: IconName;
  size?: number;
  tint?: string;
  /** Points a directional icon backward, as in a Back control. */
  back?: boolean;
}

/** Decorative: the control or text beside it carries the name for a screen reader. */
export function Icon({ name, size = sizes.icon.row, tint = color['icon.default'], back = false }: IconProps) {
  const rtl = useLocale() === 'ar';
  const flipped = DIRECTIONAL.has(name) && rtl !== back;
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      style={flipped && { transform: [{ scaleX: -1 }] }}
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      testID={`icon-${name}${flipped ? '-flipped' : ''}`}
    >
      <Path
        d={ICON_PATHS[name]}
        fill="none"
        stroke={tint}
        strokeWidth={sizes.iconStroke}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}
