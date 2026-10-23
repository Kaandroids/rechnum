package de.rechnum.organization;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;

import de.rechnum.Mailpit;
import de.rechnum.Superuser;
import de.rechnum.TestClientAddresses;
import de.rechnum.TestcontainersConfiguration;
import java.util.UUID;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestClientAddresses.class})
class InvitationIntegrationTest {

    private static final String PASSWORD = "correct horse battery staple";
    private static final Pattern TOKEN_IN_LINK =
            Pattern.compile("http://localhost:4200/invitations\\?token=([A-Za-z0-9_-]+)");

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private Mailpit mailpit;

    @Autowired
    private PasswordEncoder passwordEncoder;

    @Test
    void theInviteeGetsALinkToTheOrganization() {
        var owner = member(Role.OWNER);
        var email = newEmail();

        assertThat(invite(owner, email, Role.ACCOUNTANT)).hasStatus(HttpStatus.ACCEPTED);

        var mail = mailpit.awaitLatestEmail(email, 1);
        assertThat(mail.subject()).isEqualTo("Einladung zu Muster GmbH bei rechnum");
        assertThat(mail.text()).contains("„Muster GmbH“", "als Buchhalter", "7 Tage");
        var preview = preview(tokenFrom(mail));
        assertThat(preview).hasStatus(HttpStatus.OK);
        assertThat(preview).bodyJson().extractingPath("$.organizationName").isEqualTo("Muster GmbH");
        assertThat(preview).bodyJson().extractingPath("$.email").isEqualTo(email);
        assertThat(preview).bodyJson().extractingPath("$.role").isEqualTo("ACCOUNTANT");
        assertThat(preview).bodyJson().extractingPath("$.hasAccount").isEqualTo(false);
    }

    // The answer must not tell the inviter whether the address has an account.
    @Test
    void theOrganizationsSideIsRecordedInTheAuditLog() {
        var owner = member(Role.OWNER);
        var email = newEmail();
        var ownerEmail = emailOf(owner.userId());

        invite(owner, email, Role.VIEWER);
        invite(owner, email, Role.ADMIN);
        resend(owner, firstInvitationId(owner));
        revoke(owner, firstInvitationId(owner));

        var invited = "{\"role\": \"%s\", \"email\": \"" + email + "\"}";
        assertThat(auditTrail(owner.organizationId()))
                .containsExactly(
                        "invitation.created " + ownerEmail + " - " + invited.formatted("VIEWER"),
                        "invitation.renewed " + ownerEmail + " {\"role\": \"VIEWER\"} " + invited.formatted("ADMIN"),
                        "invitation.resent " + ownerEmail + " - " + invited.formatted("ADMIN"),
                        "invitation.revoked " + ownerEmail + " " + invited.formatted("ADMIN") + " -");
    }

    @Test
    void theInviteesAnswersAreRecordedInTheAuditLog() {
        var owner = member(Role.OWNER);
        var accepting = userWithPassword(newEmail());
        var registering = newEmail();
        var declining = newEmail();
        invite(owner, accepting.email(), Role.ACCOUNTANT);
        invite(owner, registering, Role.VIEWER);
        invite(owner, declining, Role.VIEWER);

        accept(tokenFrom(mailpit.awaitLatestEmail(accepting.email(), 1)), accepting.id());
        register(tokenFrom(mailpit.awaitLatestEmail(registering, 1)), PASSWORD);
        mvc.post()
                .uri("/api/invitations/decline")
                .contentType(MediaType.APPLICATION_JSON)
                .content(tokenBody(tokenFrom(mailpit.awaitLatestEmail(declining, 1))))
                .exchange();

        assertThat(auditTrail(owner.organizationId()))
                .filteredOn(entry -> !entry.startsWith("invitation.created"))
                .satisfiesExactly(
                        joined -> assertThat(joined)
                                .startsWith("member.joined " + accepting.email() + " - ")
                                .contains("\"role\": \"ACCOUNTANT\""),
                        joined -> assertThat(joined)
                                .startsWith("member.joined " + registering + " - ")
                                .contains("\"role\": \"VIEWER\""),
                        declined -> assertThat(declined)
                                .startsWith("invitation.declined - ")
                                .contains(declining));
    }

    @Test
    void invitingLooksTheSameWithAndWithoutAnAccount() {
        var owner = member(Role.OWNER);
        var withAccount = invite(owner, userWithPassword(newEmail()).email(), Role.VIEWER);
        var withoutAccount = invite(owner, newEmail(), Role.VIEWER);

        assertThat(withAccount).hasStatus(HttpStatus.ACCEPTED);
        assertThat(withoutAccount).hasStatus(HttpStatus.ACCEPTED);
        assertThat(withAccount.getResponse().getContentAsByteArray())
                .isEqualTo(withoutAccount.getResponse().getContentAsByteArray());
    }

    @Test
    void invitingAMemberIsRejected() {
        var owner = member(Role.OWNER);
        var colleague = userWithPassword(newEmail());
        join(colleague.id(), owner.organizationId(), Role.VIEWER);

        assertThat(invite(owner, colleague.email().toUpperCase(), Role.VIEWER)).hasStatus(HttpStatus.CONFLICT);
    }

    @Test
    void invitingAgainReplacesTheLink() {
        var owner = member(Role.OWNER);
        var email = newEmail();
        invite(owner, email, Role.VIEWER);
        var firstToken = tokenFrom(mailpit.awaitLatestEmail(email, 1));

        invite(owner, email, Role.ADMIN);

        var secondToken = tokenFrom(mailpit.awaitLatestEmail(email, 2));
        assertThat(preview(firstToken)).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(preview(secondToken)).bodyJson().extractingPath("$.role").isEqualTo("ADMIN");
        assertThat(list(owner))
                .bodyJson()
                .extractingPath("$[*].email")
                .asArray()
                .containsExactly(email);
    }

    @Test
    void onlyOwnersInviteOwners() {
        var admin = member(Role.ADMIN);
        var owner = member(Role.OWNER);

        assertThat(invite(admin, newEmail(), Role.OWNER)).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(invite(admin, newEmail(), Role.ADMIN)).hasStatus(HttpStatus.ACCEPTED);
        assertThat(invite(owner, newEmail(), Role.OWNER)).hasStatus(HttpStatus.ACCEPTED);
    }

    @Test
    void anAdminCannotChangeAnOwnersInvitation() {
        var owner = member(Role.OWNER);
        var admin = memberOf(owner.organizationId(), Role.ADMIN);
        var email = newEmail();
        invite(owner, email, Role.OWNER);
        var invitationId = firstInvitationId(owner);

        assertThat(invite(admin, email, Role.VIEWER)).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(resend(admin, invitationId)).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(revoke(admin, invitationId)).hasStatus(HttpStatus.FORBIDDEN);
    }

    @Test
    void membersWithoutThePermissionCannotInviteOrSeeInvitations() {
        var accountant = member(Role.ACCOUNTANT);

        assertThat(invite(accountant, newEmail(), Role.VIEWER)).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(list(accountant)).hasStatus(HttpStatus.FORBIDDEN);
    }

    @Test
    void anOrganizationSeesAndChangesOnlyItsOwnInvitations() {
        var owner = member(Role.OWNER);
        var stranger = member(Role.OWNER);
        invite(owner, newEmail(), Role.VIEWER);
        var invitationId = firstInvitationId(owner);

        assertThat(list(stranger)).bodyJson().isEqualTo("[]");
        assertThat(resend(stranger, invitationId)).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(revoke(stranger, invitationId)).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(list(owner)).bodyJson().extractingPath("$[*].id").asArray().containsExactly(invitationId);
    }

    @Test
    void resendingReplacesTheLink() {
        var owner = member(Role.OWNER);
        var email = newEmail();
        invite(owner, email, Role.VIEWER);
        var firstToken = tokenFrom(mailpit.awaitLatestEmail(email, 1));

        assertThat(resend(owner, firstInvitationId(owner))).hasStatus(HttpStatus.ACCEPTED);

        var secondToken = tokenFrom(mailpit.awaitLatestEmail(email, 2));
        assertThat(preview(firstToken)).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(preview(secondToken)).hasStatus(HttpStatus.OK);
    }

    @Test
    void aRevokedInvitationCannotBeUsed() {
        var owner = member(Role.OWNER);
        var email = newEmail();
        invite(owner, email, Role.VIEWER);
        var token = tokenFrom(mailpit.awaitLatestEmail(email, 1));

        assertThat(revoke(owner, firstInvitationId(owner))).hasStatus(HttpStatus.NO_CONTENT);

        assertThat(preview(token)).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(list(owner)).bodyJson().isEqualTo("[]");
    }

    @Test
    void theInvitedAccountJoinsByAccepting() {
        var owner = member(Role.OWNER);
        var invitee = userWithPassword(newEmail());
        invite(owner, invitee.email(), Role.ACCOUNTANT);
        var token = tokenFrom(mailpit.awaitLatestEmail(invitee.email(), 1));
        assertThat(preview(token)).bodyJson().extractingPath("$.hasAccount").isEqualTo(true);

        var result = accept(token, invitee.id());

        assertThat(result).hasStatus(HttpStatus.OK);
        assertThat(result)
                .bodyJson()
                .extractingPath("$.id")
                .isEqualTo(owner.organizationId().toString());
        assertThat(result).bodyJson().extractingPath("$.role").isEqualTo("ACCOUNTANT");
        assertThat(roleOf(invitee.id(), owner.organizationId())).isEqualTo("ACCOUNTANT");
        assertThat(preview(token)).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(list(owner)).bodyJson().isEqualTo("[]");
    }

    // A forwarded link must not let someone else join.
    @Test
    void anotherAccountCannotAccept() {
        var owner = member(Role.OWNER);
        var email = newEmail();
        invite(owner, email, Role.VIEWER);
        var token = tokenFrom(mailpit.awaitLatestEmail(email, 1));
        var someoneElse = userWithPassword(newEmail());

        assertThat(accept(token, someoneElse.id())).hasStatus(HttpStatus.FORBIDDEN);

        assertThat(memberCount(owner.organizationId())).isOne();
        assertThat(preview(token)).hasStatus(HttpStatus.OK);
    }

    @Test
    void acceptingNeedsAnAccount() {
        var owner = member(Role.OWNER);
        var email = newEmail();
        invite(owner, email, Role.VIEWER);
        var token = tokenFrom(mailpit.awaitLatestEmail(email, 1));

        assertThat(mvc.post()
                        .uri("/api/invitations/accept")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(tokenBody(token)))
                .hasStatus(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void aNewInviteeCreatesTheirAccountAndJoinsInOneStep() {
        var owner = member(Role.OWNER);
        var email = newEmail();
        invite(owner, email, Role.ADMIN);
        var token = tokenFrom(mailpit.awaitLatestEmail(email, 1));

        assertThat(register(token, PASSWORD)).hasStatus(HttpStatus.NO_CONTENT);

        var user = superuser
                .sql("select id, password_hash from users where email = ?")
                .param(email)
                .query((rs, row) -> new Object[] {rs.getObject("id", UUID.class), rs.getString("password_hash")})
                .single();
        assertThat(passwordEncoder.matches(PASSWORD, (String) user[1])).isTrue();
        assertThat(roleOf((UUID) user[0], owner.organizationId())).isEqualTo("ADMIN");
        assertThat(preview(token)).hasStatus(HttpStatus.NOT_FOUND);
    }

    @Test
    void anExistingAccountSignsInInsteadOfRegistering() {
        var owner = member(Role.OWNER);
        var invitee = userWithPassword(newEmail());
        invite(owner, invitee.email(), Role.VIEWER);
        var token = tokenFrom(mailpit.awaitLatestEmail(invitee.email(), 1));

        assertThat(register(token, PASSWORD)).hasStatus(HttpStatus.CONFLICT);
        assertThat(memberCount(owner.organizationId())).isOne();
    }

    @Test
    void registeringFollowsThePasswordRules() {
        var owner = member(Role.OWNER);
        var email = newEmail();
        invite(owner, email, Role.VIEWER);
        var token = tokenFrom(mailpit.awaitLatestEmail(email, 1));

        assertThat(register(token, "too short")).hasStatus(HttpStatus.BAD_REQUEST);
    }

    // Declining needs no account: someone who does not want to join should not have to sign up.
    @Test
    void anInviteeDeclinesWithoutAnAccount() {
        var owner = member(Role.OWNER);
        var email = newEmail();
        invite(owner, email, Role.VIEWER);
        var token = tokenFrom(mailpit.awaitLatestEmail(email, 1));

        assertThat(mvc.post()
                        .uri("/api/invitations/decline")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(tokenBody(token)))
                .hasStatus(HttpStatus.NO_CONTENT);

        assertThat(preview(token)).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(register(token, PASSWORD)).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(list(owner)).bodyJson().isEqualTo("[]");
    }

    @Test
    void anExpiredLinkCannotBeUsed() {
        var owner = member(Role.OWNER);
        var email = newEmail();
        invite(owner, email, Role.VIEWER);
        var token = tokenFrom(mailpit.awaitLatestEmail(email, 1));
        superuser
                .sql("update invitations set expires_at = now() - interval '1 second' where email = ?")
                .param(email)
                .update();

        assertThat(preview(token)).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(register(token, PASSWORD)).hasStatus(HttpStatus.NOT_FOUND);
    }

    @Test
    void anUnknownLinkIsRejected() {
        assertThat(preview("unknown")).hasStatus(HttpStatus.NOT_FOUND);
    }

    @Test
    void oneAddressGetsOnlyAFewInvitationsPerHour() {
        var email = newEmail();
        for (var i = 0; i < 3; i++) {
            assertThat(invite(member(Role.OWNER), email, Role.VIEWER)).hasStatus(HttpStatus.ACCEPTED);
        }

        assertThat(invite(member(Role.OWNER), email, Role.VIEWER)).hasStatus(HttpStatus.TOO_MANY_REQUESTS);
    }

    // The audit log of the organization, oldest first, as "action actor_email old_value new_value".
    private java.util.List<String> auditTrail(UUID organizationId) {
        return superuser.sql("""
                        select concat_ws(' ', action, coalesce(actor_email, '-'), coalesce(old_value::text, '-'),
                                         coalesce(new_value::text, '-'))
                        from audit_log where tenant_id = ? order by seq""").param(organizationId).query(String.class).list();
    }

    private String emailOf(UUID userId) {
        return superuser
                .sql("select email from users where id = ?")
                .param(userId)
                .query(String.class)
                .single();
    }

    private MvcTestResult invite(Member member, String email, Role role) {
        return mvc.post()
                .uri("/api/organizations/current/invitations")
                .with(member.accessToken())
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"email": "%s", "role": "%s"}""".formatted(email, role))
                .exchange();
    }

    private MvcTestResult list(Member member) {
        return mvc.get()
                .uri("/api/organizations/current/invitations")
                .with(member.accessToken())
                .exchange();
    }

    private MvcTestResult resend(Member member, String invitationId) {
        return mvc.post()
                .uri("/api/organizations/current/invitations/{id}/resend", invitationId)
                .with(member.accessToken())
                .exchange();
    }

    private MvcTestResult revoke(Member member, String invitationId) {
        return mvc.delete()
                .uri("/api/organizations/current/invitations/{id}", invitationId)
                .with(member.accessToken())
                .exchange();
    }

    private String firstInvitationId(Member member) {
        return superuser
                .sql("select id from invitations where tenant_id = ? order by created_at limit 1")
                .param(member.organizationId())
                .query(UUID.class)
                .single()
                .toString();
    }

    private MvcTestResult preview(String token) {
        return mvc.post()
                .uri("/api/invitations/preview")
                .contentType(MediaType.APPLICATION_JSON)
                .content(tokenBody(token))
                .exchange();
    }

    private MvcTestResult accept(String token, UUID userId) {
        return mvc.post()
                .uri("/api/invitations/accept")
                .with(accessToken(userId, null))
                .contentType(MediaType.APPLICATION_JSON)
                .content(tokenBody(token))
                .exchange();
    }

    private MvcTestResult register(String token, String password) {
        return mvc.post()
                .uri("/api/invitations/register")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"token": "%s", "password": "%s"}""".formatted(token, password))
                .exchange();
    }

    private static String tokenBody(String token) {
        return """
                {"token": "%s"}""".formatted(token);
    }

    private static String tokenFrom(Mailpit.Email mail) {
        var matcher = TOKEN_IN_LINK.matcher(mail.text());
        assertThat(matcher.find()).as("invitation link in %s", mail.text()).isTrue();
        return matcher.group(1);
    }

    private String roleOf(UUID userId, UUID organizationId) {
        return superuser
                .sql("select role from memberships where user_id = ? and tenant_id = ?")
                .params(userId, organizationId)
                .query(String.class)
                .single();
    }

    private int memberCount(UUID organizationId) {
        return superuser
                .sql("select count(*) from memberships where tenant_id = ?")
                .param(organizationId)
                .query(Integer.class)
                .single();
    }

    private Member member(Role role) {
        var organizationId = superuser
                .sql("insert into organizations (name, type) values ('Muster GmbH', 'COMPANY') returning id")
                .query(UUID.class)
                .single();
        return memberOf(organizationId, role);
    }

    private Member memberOf(UUID organizationId, Role role) {
        var user = userWithPassword(newEmail());
        join(user.id(), organizationId, role);
        return new Member(user.id(), organizationId);
    }

    private void join(UUID userId, UUID organizationId, Role role) {
        superuser
                .sql("insert into memberships (tenant_id, user_id, role) values (?, ?, ?)")
                .params(organizationId, userId, role.name())
                .update();
    }

    private Account userWithPassword(String email) {
        var id = superuser
                .sql("insert into users (email, password_hash) values (?, ?) returning id")
                .params(email, passwordEncoder.encode(PASSWORD))
                .query(UUID.class)
                .single();
        return new Account(id, email);
    }

    private static String newEmail() {
        return "invitee-" + UUID.randomUUID() + "@example.com";
    }

    private static RequestPostProcessor accessToken(UUID userId, UUID organizationId) {
        return jwt().jwt(token -> {
            token.subject(userId.toString()).claim("sid", UUID.randomUUID().toString());
            if (organizationId != null) {
                token.claim("org", organizationId.toString());
            }
        });
    }

    private record Account(UUID id, String email) {}

    private record Member(UUID userId, UUID organizationId) {

        RequestPostProcessor accessToken() {
            return InvitationIntegrationTest.accessToken(userId, organizationId);
        }
    }
}
