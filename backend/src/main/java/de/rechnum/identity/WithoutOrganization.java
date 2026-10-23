package de.rechnum.identity;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Marks an endpoint, or all endpoints of a controller, that does not act in an organization, such as signing in or
 * selecting one. Every other endpoint declares the permission it needs (ADR 0022).
 */
@Target({ElementType.METHOD, ElementType.TYPE})
@Retention(RetentionPolicy.RUNTIME)
public @interface WithoutOrganization {}
