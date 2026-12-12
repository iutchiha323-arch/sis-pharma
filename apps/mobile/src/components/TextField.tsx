// The app text field (task 3.5, first version for sign-in and setup; keyboard and scrolling rules are task 3.8).
// Colors and measures come from @sis/ui (fieldColors, FIELD_METRICS). A label is required and sits above the field.
// An error shows its message in words under the field (never color alone) and is announced to screen readers.
// `secure` is for passwords: the text is hidden, nothing is suggested or corrected, and the person can show or hide it.
import { useState, type ComponentRef, type RefObject } from "react";
import { Pressable, Text, TextInput, View, type TextInputProps } from "react-native";
import { AUTH_TEXT, DEFAULT_LANGUAGE, FIELD_METRICS, fieldColors, layout, space, textStyles, writingDirectionFor, type AppLanguage, type FieldState } from "@sis/ui";
import { useTheme } from "../theme";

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
  /** Language of what is TYPED (a username is Latin even in an Arabic screen). Default: the app language. */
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
  label, value, onChangeText, error, hint, disabled = false, secure = false, contentLanguage = DEFAULT_LANGUAGE,
  autoComplete, keyboardType, returnKeyType, onSubmitEditing, maxLength, inputRef,
}: TextFieldProps) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  const [shown, setShown] = useState(false);
  const state: FieldState = disabled ? "disabled" : error !== undefined ? "error" : focused ? "focused" : "default";
  const look = fieldColors(state, colors);
  const message = error ?? hint;

  return (
    <View style={{ gap: space[1] }}>
      <Text style={{ ...textStyles.label, color: colors.text, writingDirection: labelDirection }}>{label}</Text>
      <View
        style={{
          flexDirection: "row", alignItems: "center", backgroundColor: look.background, borderColor: look.border,
          borderWidth: focused && !disabled ? FIELD_METRICS.focusedBorderWidth : FIELD_METRICS.borderWidth,
          borderRadius: FIELD_METRICS.borderRadius, paddingHorizontal: FIELD_METRICS.paddingHorizontal,
        }}
      >
        <TextInput
          ref={inputRef}
          value={value}
          onChangeText={onChangeText}
          editable={!disabled}
          secureTextEntry={secure && !shown}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          {...(autoComplete === undefined ? {} : { autoComplete })}
          {...(keyboardType === undefined ? {} : { keyboardType })}
          {...(returnKeyType === undefined ? {} : { returnKeyType })}
          {...(onSubmitEditing === undefined ? {} : { onSubmitEditing })}
          {...(maxLength === undefined ? {} : { maxLength })}
          submitBehavior="submit"
          accessibilityLabel={label}
          selectionColor={colors.primary}
          placeholderTextColor={look.placeholder}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={{
            flex: 1, minHeight: FIELD_METRICS.minHeight, paddingVertical: FIELD_METRICS.paddingVertical,
            ...textStyles[FIELD_METRICS.textRole], color: look.text, writingDirection: writingDirectionFor(contentLanguage),
          }}
        />
        {secure ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={shown ? AUTH_TEXT.hidePassword : AUTH_TEXT.showPassword}
            disabled={disabled}
            onPress={() => setShown((s) => !s)}
            style={{ minHeight: layout.touchTarget, justifyContent: "center", paddingStart: space[3] }}
          >
            <Text style={{ ...textStyles.label, color: colors.primary, writingDirection: labelDirection }}>
              {shown ? AUTH_TEXT.hidePassword : AUTH_TEXT.showPassword}
            </Text>
          </Pressable>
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
