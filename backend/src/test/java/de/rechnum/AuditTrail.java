package de.rechnum;

import java.util.List;
import java.util.UUID;

/** Reads an organization's audit log in tests, oldest first. */
public final class AuditTrail {

    private AuditTrail() {}

    /** The actions of the entries. */
    public static List<String> actions(Superuser superuser, UUID organizationId) {
        return superuser
                .sql("select action from audit_log where tenant_id = ? order by seq")
                .param(organizationId)
                .query(String.class)
                .list();
    }

    /** Each entry as {@code action actor_email old_value new_value}, with {@code -} for missing parts. */
    public static List<String> entries(Superuser superuser, UUID organizationId) {
        return superuser.sql("""
                        select concat_ws(' ', action, coalesce(actor_email, '-'), coalesce(old_value::text, '-'),
                                         coalesce(new_value::text, '-'))
                        from audit_log where tenant_id = ? order by seq""").param(organizationId).query(String.class).list();
    }
}
