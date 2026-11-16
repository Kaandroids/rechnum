package de.rechnum.identity;

import static java.lang.annotation.ElementType.FIELD;
import static java.lang.annotation.ElementType.PARAMETER;
import static java.lang.annotation.ElementType.RECORD_COMPONENT;
import static java.lang.annotation.RetentionPolicy.RUNTIME;

import jakarta.validation.Constraint;
import jakarta.validation.ConstraintValidator;
import jakarta.validation.ConstraintValidatorContext;
import jakarta.validation.Payload;
import java.lang.annotation.Documented;
import java.lang.annotation.Retention;
import java.lang.annotation.Target;
import org.jspecify.annotations.Nullable;

/**
 * Text people enter that does not begin as a spreadsheet formula would (#245): no {@code =}, {@code +}, {@code -} or
 * {@code @} first (OWASP, CSV injection). Judged as it will be stored: values are stored stripped, so what comes after
 * leading whitespace is their start, a line break or tab included. The audit log export writes such values as they are,
 * since changing one would break the check of its hash (ADR 0028), so they are refused where they are entered instead.
 */
@Constraint(validatedBy = SpreadsheetSafe.Validator.class)
@Documented
@Target({FIELD, PARAMETER, RECORD_COMPONENT})
@Retention(RUNTIME)
public @interface SpreadsheetSafe {

    String message() default "must not begin with =, +, - or @";

    Class<?>[] groups() default {};

    Class<? extends Payload>[] payload() default {};

    final class Validator implements ConstraintValidator<SpreadsheetSafe, String> {

        private static final String FORMULA_STARTS = "=+-@";

        @Override
        public boolean isValid(@Nullable String value, ConstraintValidatorContext context) {
            if (value == null) {
                return true;
            }
            // What strip() removes, and spaces it keeps such as a no-break space, hide no formula.
            var start = value.chars()
                    .filter(c -> !Character.isWhitespace(c) && !Character.isSpaceChar(c))
                    .findFirst();
            return start.isEmpty() || FORMULA_STARTS.indexOf(start.getAsInt()) < 0;
        }
    }
}
