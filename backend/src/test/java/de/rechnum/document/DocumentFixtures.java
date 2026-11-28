package de.rechnum.document;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;

import de.rechnum.Superuser;
import java.io.UnsupportedEncodingException;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

/** Organizations, their members and their uploads, as the document tests set them up. */
public final class DocumentFixtures {

    private final MockMvcTester mvc;
    private final Superuser superuser;

    public DocumentFixtures(MockMvcTester mvc, Superuser superuser) {
        this.mvc = mvc;
        this.superuser = superuser;
    }

    public UUID organization() {
        return superuser
                .sql("insert into organizations (name, type) values ('Muster GmbH', 'COMPANY') returning id")
                .query(UUID.class)
                .single();
    }

    /**
     * Each account of the document's positions without doubt, as a person leaves them once right (ADR 0053): for tests
     * of what else holds an invoice back than its accounts, whose samples the recorded model gives doubtful ones.
     */
    public void accountsRight(UUID documentId) {
        superuser.sql("""
                        update invoice_position_accounts a set doubts = '{}' from invoices i
                        where i.id = a.invoice_id and i.document_id = ?""").param(documentId).update();
    }

    public Member member(UUID organizationId, String role) {
        return member(organizationId, role, null, null);
    }

    Member member(UUID organizationId, String role, @Nullable String firstName, @Nullable String lastName) {
        var email = "member-" + UUID.randomUUID() + "@example.com";
        var userId = superuser
                .sql("insert into users (email, password_hash, first_name, last_name) values (?, 'unused', ?, ?)"
                        + " returning id")
                .params(email, firstName, lastName)
                .query(UUID.class)
                .single();
        superuser
                .sql("insert into memberships (tenant_id, user_id, role) values (?, ?, ?)")
                .params(organizationId, userId, role)
                .update();
        return new Member(userId, email, organizationId);
    }

    MvcTestResult post(Member member, String fileName, byte[] content) {
        return mvc.post()
                .uri("/api/organizations/current/documents")
                .multipart()
                .file(new MockMultipartFile("file", fileName, "application/pdf", content))
                .with(member.accessToken())
                .exchange();
    }

    /** Uploads and answers the new document's id. */
    public UUID upload(Member member, String fileName, String content) {
        return upload(member, fileName, content.getBytes(StandardCharsets.US_ASCII));
    }

    public UUID upload(Member member, String fileName, byte[] content) {
        var result = post(member, fileName, content);
        assertThat(result).hasStatus(HttpStatus.CREATED);
        return idOf(result);
    }

    static UUID idOf(MvcTestResult result) {
        return UUID.fromString(body(result).replaceAll(".*\"id\":\"([^\"]+)\".*", "$1"));
    }

    static String body(MvcTestResult result) {
        try {
            return result.getResponse().getContentAsString();
        } catch (UnsupportedEncodingException e) {
            throw new IllegalStateException(e);
        }
    }

    public record Member(UUID userId, String email, UUID organizationId) {

        public RequestPostProcessor accessToken() {
            return jwt().jwt(token -> token.subject(userId.toString())
                    .claim("sid", UUID.randomUUID().toString())
                    .claim("org", organizationId.toString()));
        }
    }
}
