package de.rechnum.organization;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;

import com.jayway.jsonpath.JsonPath;
import de.rechnum.AuditTrail;
import de.rechnum.Mailpit;
import de.rechnum.Superuser;
import de.rechnum.TestClientAddresses;
import de.rechnum.TestcontainersConfiguration;
import jakarta.servlet.http.Cookie;
import java.sql.DriverManager;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.testcontainers.postgresql.PostgreSQLContainer;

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

    @Autowired
    private PostgreSQLContainer postgres;

    @Autowired
    private JwtDecoder jwtDecoder;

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
        // Seven days from now: the link's validity (InvitationService.VALIDITY).
        assertThat(preview)
                .bodyJson()
                .extractingPath("$.expiresAt")
                .asString()
                .satisfies(expiresAt -> assertThat(Instant.parse(expiresAt))
                        .isBetween(
                                Instant.now().plus(Duration.ofDays(7)).minus(Duration.ofMinutes(5)),
                                Instant.now().plus(Duration.ofDays(7))));
    }

    @Test
    void theOrganizationsSideIsRecordedInTheAuditLog() {
        var owner = member(Role.OWNER);
        var email = newEmail();
        var ownerEmail = emailOf(owner.userId());

        invite(owner, email, Role.VIEWER);
        invite(owner, email, Role.ADMIN);
        resend(owner, firstInvitationId(owner));
        revoke(owner, firstInvitationId(owner));

        assertThat(AuditTrail.actions(superuser, owner.organizationId()))
                .containsExactly("invitation.created", "invitation.renewed", "invitation.resent", "invitation.revoked");
        var entries = AuditTrail.entries(superuser, owner.organizationId());
        assertThat(entries).allSatisfy(entry -> assertThat(entry).contains(ownerEmail, email));
        assertThat(entries.get(1))
                .as("renewed from viewer to admin")
                .containsSubsequence("\"role\": \"VIEWER\"", "\"role\": \"ADMIN\"");
        assertThat(entries.get(3)).as("revoked: only the old values").endsWith(" -");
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

        assertThat(AuditTrail.entries(superuser, owner.organizationId()))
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

    // The invitee's answer locks the invitation, then the organization's audit chain. Revoking must take them in the
    // same
    // order, or the two wait for each other.
    @Test
    void revokingWhileTheInviteeAnswersDoesNotDeadlock() throws Exception {
        var owner = member(Role.OWNER);
        invite(owner, newEmail(), Role.VIEWER);
        var invitationId = firstInvitationId(owner);

        try (var invitee = DriverManager.getConnection(
                        postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
                var threads = Executors.newVirtualThreadPerTaskExecutor()) {
            invitee.setAutoCommit(false);
            try (var lockInvitation =
                    invitee.prepareStatement("select 1 from invitations where id = ?::uuid for update")) {
                lockInvitation.setString(1, invitationId);
                lockInvitation.execute();
            }
            var revoking = threads.submit(() -> revoke(owner, invitationId));
            await().atMost(Duration.ofSeconds(10)).until(this::aRequestWaitsForALock);

            try (var lockChain =
                    invitee.prepareStatement("select pg_advisory_xact_lock(hashtextextended('audit_log:' || ?, 0))")) {
                lockChain.setString(1, owner.organizationId().toString());
                lockChain.execute();
            }
            invitee.commit();

            assertThat(revoking.get(10, TimeUnit.SECONDS)).hasStatus(HttpStatus.NO_CONTENT);
        }
    }

    // The answer must not tell the inviter whether the address has an account.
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
    void registeringThroughAnInvitationSignsTheNewMemberIn() throws Exception {
        var owner = member(Role.OWNER);
        var email = newEmail();
        invite(owner, email, Role.ACCOUNTANT);
        var token = tokenFrom(mailpit.awaitLatestEmail(email, 1));

        var registered = register(token, PASSWORD);

        var cookie = registered.getResponse().getHeader(HttpHeaders.SET_COOKIE);
        assertThat(cookie).startsWith("__Secure-refresh_token=").contains("HttpOnly", "SameSite=Strict");
        // The client gets its access token with a refresh, already for the organization it joined.
        var refreshed = mvc.post()
                .uri("/api/auth/refresh")
                .header(HttpHeaders.ORIGIN, "http://localhost:4200")
                .cookie(new Cookie(
                        "__Secure-refresh_token", cookie.substring(cookie.indexOf('=') + 1, cookie.indexOf(';'))))
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"organizationId": "%s"}""".formatted(owner.organizationId()))
                .exchange();
        assertThat(refreshed).hasStatus(HttpStatus.OK);
        String accessToken = JsonPath.read(refreshed.getResponse().getContentAsString(), "$.accessToken");
        var userId = superuser
                .sql("select id from users where email = ?")
                .param(email)
                .query(UUID.class)
                .single();
        var claims = jwtDecoder.decode(accessToken);
        assertThat(claims.getSubject()).isEqualTo(userId.toString());
        assertThat(claims.getClaimAsString("org"))
                .isEqualTo(owner.organizationId().toString());
    }

    @Test
    void anUnknownLinkSignsNobodyIn() {
        var refused = register("unknown-token", PASSWORD);

        assertThat(refused).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(refused.getResponse().getHeader(HttpHeaders.SET_COOKIE)).isNull();
    }

    @Test
    void anExistingAccountSignsInInsteadOfRegistering() {
        var owner = member(Role.OWNER);
        var invitee = userWithPassword(newEmail());
        invite(owner, invitee.email(), Role.VIEWER);
        var token = tokenFrom(mailpit.awaitLatestEmail(invitee.email(), 1));

        var refused = register(token, PASSWORD);

        assertThat(refused).hasStatus(HttpStatus.CONFLICT);
        assertThat(refused.getResponse().getHeader(HttpHeaders.SET_COOKIE)).isNull();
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
    }

    // Whoever looks at the open invitations sees what became of it, not only that it went (#251).
    @Test
    void aDeclinedInvitationStaysInTheListForAWeek() {
        var owner = member(Role.OWNER);
        var email = newEmail();
        invite(owner, email, Role.VIEWER);
        decline(tokenFrom(mailpit.awaitLatestEmail(email, 1)));

        assertThat(list(owner)).bodyJson().extractingPath("$[0].email").isEqualTo(email);
        assertThat(list(owner)).bodyJson().extractingPath("$[0].declinedAt").isNotNull();

        superuser
                .sql("update invitations set declined_at = now() - interval '8 days' where email = ?")
                .param(email)
                .update();

        assertThat(list(owner)).bodyJson().isEqualTo("[]");
    }

    @Test
    void anOpenInvitationIsListedWithoutADecline() {
        var owner = member(Role.OWNER);
        invite(owner, newEmail(), Role.VIEWER);

        assertThat(list(owner)).bodyJson().extractingPath("$[0].declinedAt").isNull();
    }

    // Invited again: the new invitation is the one listed, not the address twice.
    @Test
    void aNewInvitationTakesThePlaceOfTheDeclinedOne() {
        var owner = member(Role.OWNER);
        var email = newEmail();
        invite(owner, email, Role.VIEWER);
        decline(tokenFrom(mailpit.awaitLatestEmail(email, 1)));

        invite(owner, email, Role.ACCOUNTANT);

        assertThat(list(owner)).bodyJson().extractingPath("$.length()").isEqualTo(1);
        assertThat(list(owner)).bodyJson().extractingPath("$[0].role").isEqualTo("ACCOUNTANT");
        assertThat(list(owner)).bodyJson().extractingPath("$[0].declinedAt").isNull();
    }

    // Invited again and that one accepted or withdrawn: the old decline does not come back (#251).
    @Test
    void aDeclineStaysReplacedWhateverBecameOfTheNextInvitation() throws Exception {
        var owner = member(Role.OWNER);
        var email = newEmail();
        invite(owner, email, Role.VIEWER);
        decline(tokenFrom(mailpit.awaitLatestEmail(email, 1)));
        invite(owner, email, Role.ACCOUNTANT);
        var next = JsonPath.<String>read(list(owner).getResponse().getContentAsString(), "$[0].id");

        assertThat(mvc.delete()
                        .uri("/api/organizations/current/invitations/{id}", next)
                        .with(owner.accessToken()))
                .hasStatus(HttpStatus.NO_CONTENT);

        assertThat(list(owner)).bodyJson().isEqualTo("[]");
    }

    // Declined, invited again and declined again: the address is listed once, with its latest decline.
    @Test
    void anAddressDeclinedTwiceIsListedOnce() {
        var owner = member(Role.OWNER);
        var email = newEmail();
        invite(owner, email, Role.VIEWER);
        decline(tokenFrom(mailpit.awaitLatestEmail(email, 1)));
        invite(owner, email, Role.ACCOUNTANT);
        decline(tokenFrom(mailpit.awaitLatestEmail(email, 2)));

        assertThat(list(owner)).bodyJson().extractingPath("$.length()").isEqualTo(1);
        assertThat(list(owner)).bodyJson().extractingPath("$[0].role").isEqualTo("ACCOUNTANT");
    }

    @Test
    void theInviterLearnsOfTheDeclineByEmail() {
        var owner = member(Role.OWNER);
        var email = newEmail();
        invite(owner, email, Role.VIEWER);

        decline(tokenFrom(mailpit.awaitLatestEmail(email, 1)));

        var told = mailpit.awaitLatestEmail(emailOf(owner.userId()), 1);
        assertThat(told.subject()).isEqualTo("Einladung zu Muster GmbH abgelehnt");
        assertThat(told.text()).contains(email + " hat Ihre Einladung abgelehnt");
    }

    // Left meantime: not told about an organization they no longer belong to; the audit log keeps it.
    @Test
    void anInviterWhoLeftIsNotTold() {
        var owner = member(Role.OWNER);
        var admin = memberOf(owner.organizationId(), Role.ADMIN);
        var email = newEmail();
        invite(admin, email, Role.VIEWER);
        superuser
                .sql("delete from memberships where user_id = ?")
                .param(admin.userId())
                .update();

        decline(tokenFrom(mailpit.awaitLatestEmail(email, 1)));

        await().during(Duration.ofSeconds(2))
                .atMost(Duration.ofSeconds(3))
                .until(() -> mailpit.emailsTo(emailOf(admin.userId())).isEmpty());
    }

    private void decline(String token) {
        assertThat(mvc.post()
                        .uri("/api/invitations/decline")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(tokenBody(token)))
                .hasStatus(HttpStatus.NO_CONTENT);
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

    private String emailOf(UUID userId) {
        return superuser
                .sql("select email from users where id = ?")
                .param(userId)
                .query(String.class)
                .single();
    }

    private boolean aRequestWaitsForALock() {
        return superuser
                        .sql(
                                "select count(*) from pg_stat_activity where usename = 'rechnum_app' and wait_event_type = 'Lock'")
                        .query(Integer.class)
                        .single()
                > 0;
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

    // The audit log export writes values as they are (ADR 0028): a formula is refused where it is entered (#245).
    @Test
    void anAddressOrANameThatBeginsAsAFormulaIsRejected() {
        var owner = member(Role.OWNER);
        assertThat(invite(owner, "-" + newEmail(), Role.VIEWER)).hasStatus(HttpStatus.BAD_REQUEST);

        var email = newEmail();
        invite(owner, email, Role.VIEWER);
        var token = tokenFrom(mailpit.awaitLatestEmail(email, 1));
        // As the name is stored: stripped, so a line break in front would leave the formula first.
        for (var names : List.of(List.of("=1", "Schulz"), List.of("Moritz", "@SUM(1)"), List.of("\\n=1", "Schulz"))) {
            assertThat(register(token, names.get(0), names.get(1))).hasStatus(HttpStatus.BAD_REQUEST);
        }
    }

    @Test
    void aNewInviteeGivesTheirNameWithThePassword() {
        var owner = member(Role.OWNER);
        var email = newEmail();
        invite(owner, email, Role.VIEWER);
        var token = tokenFrom(mailpit.awaitLatestEmail(email, 1));

        var result = mvc.post()
                .uri("/api/invitations/register")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"token": "%s", "password": "%s", "firstName": " Moritz ", "lastName": "Schulz"}""".formatted(token, PASSWORD))
                .exchange();

        assertThat(result).hasStatus(HttpStatus.NO_CONTENT);
        var members = mvc.get()
                .uri("/api/organizations/current/members")
                .with(owner.accessToken())
                .exchange();
        assertThat(members)
                .bodyJson()
                .extractingPath("$[?(@.email == '%s')].firstName".formatted(email))
                .asArray()
                .containsExactly("Moritz");
        assertThat(members)
                .bodyJson()
                .extractingPath("$[?(@.email == '%s')].lastName".formatted(email))
                .asArray()
                .containsExactly("Schulz");
    }

    private MvcTestResult register(String token, String firstName, String lastName) {
        return mvc.post()
                .uri("/api/invitations/register")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"token": "%s", "password": "%s", "firstName": "%s", "lastName": "%s"}""".formatted(token, PASSWORD, firstName, lastName))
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
