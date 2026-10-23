package de.rechnum.identity;

import static java.lang.annotation.ElementType.FIELD;
import static java.lang.annotation.ElementType.METHOD;
import static java.lang.annotation.ElementType.PARAMETER;
import static java.lang.annotation.RetentionPolicy.RUNTIME;

import jakarta.validation.Constraint;
import jakarta.validation.Payload;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.lang.annotation.Documented;
import java.lang.annotation.Retention;
import java.lang.annotation.Target;

/**
 * A password being chosen. The rules follow NIST SP 800-63B (ADR 0006): length only, no composition rules. The frontend
 * checks the same limits (frontend/src/app/auth/password-rules.ts).
 */
@NotNull
@Size(min = NewPassword.MIN_LENGTH, max = NewPassword.MAX_LENGTH)
@Constraint(validatedBy = {})
@Documented
@Target({FIELD, METHOD, PARAMETER})
@Retention(RUNTIME)
public @interface NewPassword {

    int MIN_LENGTH = 12;

    // Bounds the work of hashing an attacker-chosen input.
    int MAX_LENGTH = 128;

    String message() default "must be between " + MIN_LENGTH + " and " + MAX_LENGTH + " characters";

    Class<?>[] groups() default {};

    Class<? extends Payload>[] payload() default {};
}
