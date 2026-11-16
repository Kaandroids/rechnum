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
 * Text people enter that does not begin as a spreadsheet formula would (#245): no {@code =}, {@code +}, {@code -},
 * {@code @}, tab or carriage return first, once leading spaces are gone (OWASP, CSV injection). The audit log export
 * writes such values as they are, since changing one would break the check of its hash (ADR 0028), so they are refused
 * where they are entered instead.
 */
@Constraint(validatedBy = SpreadsheetSafe.Validator.class)
@Documented
@Target({FIELD, PARAMETER, RECORD_COMPONENT})
@Retention(RUNTIME)
public @interface SpreadsheetSafe {

    String message() default "must not begin with =, +, -, @, a tab or a carriage return";

    Class<?>[] groups() default {};

    Class<? extends Payload>[] payload() default {};

    final class Validator implements ConstraintValidator<SpreadsheetSafe, String> {

        private static final String FORMULA_STARTS = "=+-@\t\r";

        @Override
        public boolean isValid(@Nullable String value, ConstraintValidatorContext context) {
            if (value == null) {
                return true;
            }
            // Spaces before it do not hide a formula; tab and carriage return are no spaces here but starts.
            var start = value.chars().filter(c -> !Character.isSpaceChar(c)).findFirst();
            return start.isEmpty() || FORMULA_STARTS.indexOf(start.getAsInt()) < 0;
        }
    }
}
