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
 * A first or last name being given (#159): optional, judged as it will be stored ({@link PersonName}), so its length
 * counts after trimming, and without control characters, which the database or an email could not take.
 */
@Constraint(validatedBy = PersonNamePart.Validator.class)
@Documented
@Target({FIELD, PARAMETER, RECORD_COMPONENT})
@Retention(RUNTIME)
public @interface PersonNamePart {

    String message() default "must be at most " + PersonName.MAX_LENGTH + " characters, without control characters";

    Class<?>[] groups() default {};

    Class<? extends Payload>[] payload() default {};

    final class Validator implements ConstraintValidator<PersonNamePart, String> {

        @Override
        public boolean isValid(@Nullable String value, ConstraintValidatorContext context) {
            var part = PersonName.clean(value);
            return part == null
                    || (part.codePointCount(0, part.length()) <= PersonName.MAX_LENGTH
                            && part.codePoints().noneMatch(Character::isISOControl));
        }
    }
}
