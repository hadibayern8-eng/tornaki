import { useEffect, useState, type ComponentProps } from 'react';
import { View } from 'react-native';
import { BACK_REPEAT_MS } from './back';
import { Button } from './Button';

/**
 * A button that decides something and appears where the last one was pressed. A gesture that begins right after it
 * appeared belongs to the press before it and does nothing, however long it lasts (owner decision 73A).
 *
 * Until then the phone passes the button over when a finger comes down. Whose touch it is is decided only there, so
 * the button never hears of such a gesture: nothing has to be remembered of it, or forgotten when it is cancelled.
 * A screen reader presses without a touch, so the press itself waits as well.
 */
export function DeliberateButton({ onPress, ...button }: ComponentProps<typeof Button>) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), BACK_REPEAT_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    // Not collapsable: Android would otherwise take this view out again when it opens to touches.
    <View collapsable={false} pointerEvents={ready ? 'auto' : 'none'}>
      <Button {...button} onPress={() => ready && onPress()} />
    </View>
  );
}
