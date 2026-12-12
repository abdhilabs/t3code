import { useGT } from "gt-react-native";
import { Platform } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";
import type { SharedSlotTab } from "./navigation-tab-order";

export function SharedSlotTitle(_props: { readonly tab: SharedSlotTab }) {
  const gt = useGT();
  const { scale } = useAndroidControlSizing();
  return (
    <Text
      allowFontScaling={Platform.OS === "ios"}
      maxFontSizeMultiplier={1.4}
      numberOfLines={1}
      className="font-t3-bold text-foreground"
      style={{ fontSize: 20 * scale, letterSpacing: -0.4 * scale }}
    >
      {gt`Pull requests`}
    </Text>
  );
}
