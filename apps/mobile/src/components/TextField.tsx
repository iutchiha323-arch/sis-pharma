// The app text field (first version for sign-in and setup in 3.5; kinds, keyboard and scrolling rules in 3.8).
// Colors and measures come from @sis/ui (fieldColors, FIELD_METRICS). A label is required and sits above the field.
// An error shows its message in words under the field (never color alone) and is announced to screen readers.
// `secure` is for passwords: the text is hidden, nothing is suggested or corrected, and the person can show or hide it.
// `kind` (task 3.8) chooses the keyboard and what may be typed: integer, decimal and phone fields turn Arabic digits into 0-9 as they are typed,
// so the field always shows what will be stored. Other kinds are never edited. All of it is decided in @sis/ui (keyboard.ts).
// When the field gets focus it asks the surrounding FormScroll to scroll it into view above the keyboard.
import { useRef, useState, type ComponentRef, type RefObject } from "react";
import { Text, TextInput, View, type TextInputProps } from "react-native";
import { FocusPressable } from "./FocusPressable";
import { DEFAULT_LANGUAGE, FIELD_METRICS, fieldColors, fieldInputProfile, layout, sanitizeFieldText, space, submitBehaviorFor, textStyles, writingDirectionFor, authWords, type AppLanguage, type FieldKind, type FieldState } from "@sis/ui";
import { useTheme } from "../theme";
import { useLanguage } from "../language";
import { useFieldReveal, type FieldFrame } from "./FormScroll";

/** The object a field gives back to its screen, to move the cursor with focus(). */
export type FieldInput = ComponentRef<typeof TextInput>;

export interface TextFieldProps {
  readonly label: string;
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  readonly error?: string | undefined;
  readonly hint?: string | undefined;
  readonly disabled?: boolean;
  /** A password: hidden text, no suggestions, with a show/hide button. */
  readonly secure?: boolean;
  /** What is typed here: chooses the keyboard and cleans number fields. Default: plain text. */
  readonly kind?: FieldKind;
  /** Decimal fields: digits kept after the point. */
  readonly maxFractionDigits?: number;
  /** Language of what is TYPED (a username is Latin even in an Arabic screen). Default: that of the kind. */
  readonly contentLanguage?: AppLanguage;
  readonly autoComplete?: TextInputProps["autoComplete"];
  readonly keyboardType?: TextInputProps["keyboardType"];
  readonly returnKeyType?: TextInputProps["returnKeyType"];
  readonly onSubmitEditing?: () => void;
  readonly maxLength?: number;
  readonly inputRef?: RefObject<FieldInput | null>;
}

const labelDirection = writingDirectionFor(DEFAULT_LANGUAGE);

export function TextField({
  label, value, onChangeText, error, hint, disabled = false, secure = false, kind = "text", maxFractionDigits, contentLanguage,
  autoComplete, keyboardType, returnKeyType, onSubmitEditing, maxLength, inputRef,
}: TextFieldProps) {
  const AUTH_TEXT = authWords(useLanguage().language).text;
  const { colors } = useTheme();
  const scroller = useFieldReveal();
  const frameRef = useRef<FieldFrame | null>(null);
  const [focused, setFocused] = useState(false);
  const [shown, setShown] = useState(false);
  const profile = fieldInputProfile(kind);
  const multiline = profile.multiline && !secure;
  const state: FieldState = disabled ? "disabled" : error !== undefined ? "error" : focused ? "focused" : "default";
  const look = fieldColors(state, colors);
  const message = error ?? hint;
  const options = maxFractionDigits === undefined ? {} : { maxFractionDigits };

  return (
    <View ref={frameRef} collapsable={false} style={{ gap: space[1] }}>
      <Text style={{ ...textStyles.label, color: colors.text, writingDirection: labelDirection }}>{label}</Text>
      <View
        style={{
          flexDirection: "row", alignItems: multiline ? "flex-start" : "center", backgroundColor: look.background, borderColor: look.border,
          borderWidth: focused && !disabled ? FIELD_METRICS.focusedBorderWidth : FIELD_METRICS.borderWidth,
          borderRadius: FIELD_METRICS.borderRadius, paddingHorizontal: FIELD_METRICS.paddingHorizontal,
        }}
      >
        <TextInput
          ref={inputRef}
          value={value}
          onChangeText={(text) => onChangeText(sanitizeFieldText(kind, text, options))}
          editable={!disabled}
          secureTextEntry={secure && !shown}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          keyboardType={keyboardType ?? profile.keyboardType}
          multiline={multiline}
          selectTextOnFocus={profile.selectOnFocus}
          {...(autoComplete === undefined ? {} : { autoComplete })}
          {...(returnKeyType === undefined ? {} : { returnKeyType })}
          {...(onSubmitEditing === undefined ? {} : { onSubmitEditing })}
          {...(maxLength === undefined ? {} : { maxLength })}
          submitBehavior={submitBehaviorFor(returnKeyType, multiline)}
          accessibilityLabel={label}
          selectionColor={colors.primary}
          placeholderTextColor={look.placeholder}
          onFocus={() => { setFocused(true); scroller?.reveal(frameRef); }}
          onBlur={() => { setFocused(false); scroller?.release(frameRef); }}
          style={{
            flex: 1, minHeight: multiline ? FIELD_METRICS.multilineMinHeight : FIELD_METRICS.minHeight, paddingVertical: FIELD_METRICS.paddingVertical,
            ...textStyles[FIELD_METRICS.textRole], color: look.text, writingDirection: writingDirectionFor(contentLanguage ?? profile.contentLanguage),
            textAlignVertical: multiline ? "top" : "center",
          }}
        />
        {secure ? (
          <FocusPressable
            accessibilityRole="button"
            accessibilityLabel={shown ? AUTH_TEXT.hidePassword : AUTH_TEXT.showPassword}
            disabled={disabled}
            onPress={() => setShown((s) => !s)}
            style={{ minHeight: layout.touchTarget, justifyContent: "center", paddingStart: space[3] }}
          >
            <Text style={{ ...textStyles.label, color: colors.primary, writingDirection: labelDirection }}>
              {shown ? AUTH_TEXT.hidePassword : AUTH_TEXT.showPassword}
            </Text>
          </FocusPressable>
        ) : null}
      </View>
      {message === undefined ? null : (
        <Text accessibilityLiveRegion={error === undefined ? "none" : "polite"} style={{ ...textStyles.bodySmall, color: look.message, writingDirection: labelDirection }}>
          {message}
        </Text>
      )}
    </View>
  );
}
