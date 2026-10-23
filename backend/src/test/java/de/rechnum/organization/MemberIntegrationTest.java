package de.rechnum.organization;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.awaitility.Awaitility.await;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;

import de.rechnum.AuditTrail;
import de.rechnum.Mailpit;
import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class MemberIntegrationTest {

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private Mailpit mailpit;

    @Autowired
    private MemberService members;

    @Autowired
    private TransactionTemplate transaction;

    @Test
    void everyMemberSeesTheMembersWithTheirRoles() {
        var organization = organization();
        var owner = member(organization, Role.OWNER);
        var viewer = member(organization, Role.VIEWER);

        var result = mvc.get()
                .uri("/api/organizations/current/members")
                .with(viewer.accessToken())
                .exchange();

        assertThat(result).hasStatus(HttpStatus.OK);
        assertThat(result)
                .bodyJson()
                .extractingPath("$[*].email")
                .asArray()
                .containsExactly(owner.email(), viewer.email());
        assertThat(result).bodyJson().extractingPath("$[*].role").asArray().containsExactly("OWNER", "VIEWER");
    }

    @Test
    void anAdminChangesTheRoleOfAMember() {
        var organization = organization();
        var admin = member(organization, Role.ADMIN);
        var viewer = member(organization, Role.VIEWER);

        var result = changeRole(admin, viewer, Role.ACCOUNTANT);

        assertThat(result).hasStatus(HttpStatus.OK);
        assertThat(result).bodyJson().extractingPath("$.role").isEqualTo("ACCOUNTANT");
        assertThat(roleOf(viewer)).isEqualTo("ACCOUNTANT");
    }

    @Test
    void changesToMembersAreRecordedInTheAuditLog() {
        var organization = organization();
        var owner = member(organization, Role.OWNER);
        var changed = member(organization, Role.VIEWER);
        var removed = member(organization, Role.VIEWER);
        var leaving = member(organization, Role.ACCOUNTANT);

        changeRole(owner, changed, Role.ADMIN);
        remove(owner, removed);
        leave(leaving);

        assertThat(AuditTrail.entries(superuser, organization))
                .containsExactly(
                        "member.role_changed " + owner.email() + " {\"role\": \"VIEWER\"} {\"role\": \"ADMIN\"}",
                        "member.removed " + owner.email() + " {\"role\": \"VIEWER\"} -",
                        "member.left " + leaving.email() + " {\"role\": \"ACCOUNTANT\"} -");
    }

    // A repeated request changes nothing, so the append-only log gets no entry for it.
    @Test
    void anUnchangedRoleLeavesNoEntry() {
        var organization = organization();
        var owner = member(organization, Role.OWNER);
        var admin = member(organization, Role.ADMIN);

        assertThat(changeRole(owner, admin, Role.ADMIN)).hasStatus(HttpStatus.OK);

        assertThat(AuditTrail.entries(superuser, organization)).isEmpty();
    }

    @Test
    void aRejectedChangeLeavesNoEntry() {
        var organization = organization();
        var owner = member(organization, Role.OWNER);

        changeRole(owner, owner, Role.ADMIN);

        assertThat(AuditTrail.entries(superuser, organization)).isEmpty();
    }

    @Test
    void onlyOwnersActOnOwners() {
        var organization = organization();
        var owner = member(organization, Role.OWNER);
        var admin = member(organization, Role.ADMIN);
        var otherAdmin = member(organization, Role.ADMIN);

        assertThat(changeRole(admin, owner, Role.VIEWER)).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(changeRole(admin, otherAdmin, Role.OWNER)).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(remove(admin, owner)).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(roleOf(owner)).isEqualTo("OWNER");

        assertThat(changeRole(owner, otherAdmin, Role.OWNER)).hasStatus(HttpStatus.OK);
    }

    @Test
    void membersWithoutThePermissionCannotChangeOthers() {
        var organization = organization();
        var accountant = member(organization, Role.ACCOUNTANT);
        var viewer = member(organization, Role.VIEWER);

        assertThat(changeRole(accountant, viewer, Role.ACCOUNTANT)).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(remove(accountant, viewer)).hasStatus(HttpStatus.FORBIDDEN);
    }

    @Test
    void theLastOwnerKeepsTheRole() {
        var organization = organization();
        var owner = member(organization, Role.OWNER);

        assertThat(changeRole(owner, owner, Role.ADMIN)).hasStatus(HttpStatus.CONFLICT);
        assertThat(remove(owner, owner)).hasStatus(HttpStatus.CONFLICT);
        assertThat(leave(owner)).hasStatus(HttpStatus.CONFLICT);
        assertThat(roleOf(owner)).isEqualTo("OWNER");
    }

    @Test
    void anOwnerStepsDownOnceThereIsAnotherOne() {
        var organization = organization();
        var owner = member(organization, Role.OWNER);
        member(organization, Role.OWNER);

        assertThat(changeRole(owner, owner, Role.ADMIN)).hasStatus(HttpStatus.OK);

        assertThat(roleOf(owner)).isEqualTo("ADMIN");
    }

    @Test
    void anOwnerDemotedByAnotherOwnerIsTold() {
        var organization = organization();
        var owner = member(organization, Role.OWNER);
        var demoted = member(organization, Role.OWNER);

        assertThat(changeRole(owner, demoted, Role.VIEWER)).hasStatus(HttpStatus.OK);

        var mail = mailpit.awaitLatestEmail(demoted.email(), 1);
        assertThat(mail.subject()).isEqualTo("Ihre Rolle bei Muster GmbH wurde geändert");
        assertThat(mail.text()).contains(owner.email(), "in Leser");
    }

    @Test
    void anOwnerRemovedByAnotherOwnerIsTold() {
        var organization = organization();
        var owner = member(organization, Role.OWNER);
        var removed = member(organization, Role.OWNER);

        assertThat(remove(owner, removed)).hasStatus(HttpStatus.NO_CONTENT);

        var mail = mailpit.awaitLatestEmail(removed.email(), 1);
        assertThat(mail.subject()).isEqualTo("Sie wurden aus Muster GmbH entfernt");
        assertThat(mail.text()).contains(owner.email());
    }

    @Test
    void aRemovedMemberLosesAccessWithTheNextRequest() {
        var organization = organization();
        var admin = member(organization, Role.ADMIN);
        var viewer = member(organization, Role.VIEWER);

        assertThat(remove(admin, viewer)).hasStatus(HttpStatus.NO_CONTENT);

        assertThat(memberCount(organization)).isOne();
        assertThat(mvc.get()
                        .uri("/api/organizations/current")
                        .with(viewer.accessToken())
                        .exchange())
                .hasStatus(HttpStatus.FORBIDDEN);
    }

    @Test
    void aMemberLeavesOnTheirOwn() {
        var organization = organization();
        member(organization, Role.OWNER);
        var viewer = member(organization, Role.VIEWER);

        assertThat(leave(viewer)).hasStatus(HttpStatus.NO_CONTENT);

        assertThat(memberCount(organization)).isOne();
    }

    @Test
    void usersOfOtherOrganizationsAreNotFound() {
        var admin = member(organization(), Role.ADMIN);
        var stranger = member(organization(), Role.VIEWER);

        assertThat(changeRole(admin, stranger, Role.ACCOUNTANT)).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(remove(admin, stranger)).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(roleOf(stranger)).isEqualTo("VIEWER");
    }

    // Two owners step down at once: the second change waits for the first, then finds no other owner left.
    @Test
    void twoOwnersCannotStepDownAtOnce() throws Exception {
        var organizationId = organization();
        var first = member(organizationId, Role.OWNER);
        var second = member(organizationId, Role.OWNER);
        var organization = new UserOrganization(organizationId, "Muster GmbH", Role.OWNER);
        var firstChanged = new CountDownLatch(1);
        var commitFirst = new CountDownLatch(1);

        // A thread for each change: the common pool may have a single one, which the first change keeps waiting.
        try (var threads = Executors.newVirtualThreadPerTaskExecutor()) {
            var firstChange = threads.submit(() -> asMember(
                    first,
                    () -> transaction.executeWithoutResult(status -> {
                        members.changeRole(first.userId(), organization, first.userId(), Role.ADMIN);
                        firstChanged.countDown();
                        awaitLatch(commitFirst);
                    })));
            awaitLatch(firstChanged);
            var secondChange = threads.submit(() -> asMember(second, () -> {
                try {
                    members.changeRole(second.userId(), organization, second.userId(), Role.ADMIN);
                    return "changed";
                } catch (LastOwnerException e) {
                    return "rejected";
                }
            }));
            await().atMost(Duration.ofSeconds(10)).until(this::aChangeWaitsForTheLock);
            commitFirst.countDown();

            firstChange.get(10, TimeUnit.SECONDS);
            assertThat(secondChange.get(10, TimeUnit.SECONDS)).isEqualTo("rejected");
        }
        assertThat(roleOf(first)).isEqualTo("ADMIN");
        assertThat(roleOf(second)).isEqualTo("OWNER");
    }

    // The request of an owner who has just been demoted was let in with the old role; under the lock it no longer
    // counts.
    @Test
    void aDemotedOwnerCannotFinishAChangeStartedAsOwner() {
        var organizationId = organization();
        var demoted = member(organizationId, Role.OWNER);
        var target = member(organizationId, Role.OWNER);
        member(organizationId, Role.OWNER);
        var asSeenWhenTheRequestStarted = new UserOrganization(organizationId, "Muster GmbH", Role.OWNER);
        superuser
                .sql("update memberships set role = 'VIEWER' where user_id = ?")
                .param(demoted.userId())
                .update();

        assertThatThrownBy(() -> asMember(
                        demoted,
                        () -> members.changeRole(
                                demoted.userId(), asSeenWhenTheRequestStarted, target.userId(), Role.VIEWER)))
                .isInstanceOf(PermissionDeniedException.class);
        assertThat(roleOf(target)).isEqualTo("OWNER");
    }

    // Also for paths around the application, such as deleting the account of the last owner.
    @Test
    void theDatabaseKeepsAnOwnerOnEveryPath() {
        var organizationId = organization();
        var owner = member(organizationId, Role.OWNER);
        member(organizationId, Role.ADMIN);

        assertThatThrownBy(() -> superuser
                        .sql("update memberships set role = 'ADMIN' where user_id = ?")
                        .param(owner.userId())
                        .update())
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> superuser
                        .sql("delete from memberships where user_id = ?")
                        .param(owner.userId())
                        .update())
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> superuser
                        .sql("delete from users where id = ?")
                        .param(owner.userId())
                        .update())
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThat(roleOf(owner)).isEqualTo("OWNER");
    }

    private boolean aChangeWaitsForTheLock() {
        return superuser
                        .sql(
                                "select count(*) from pg_stat_activity where usename = 'rechnum_app' and wait_event_type = 'Lock'")
                        .query(Integer.class)
                        .single()
                > 0;
    }

    private MvcTestResult changeRole(Member actor, Member member, Role role) {
        return mvc.put()
                .uri("/api/organizations/current/members/{userId}/role", member.userId())
                .with(actor.accessToken())
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"role": "%s"}""".formatted(role))
                .exchange();
    }

    private MvcTestResult remove(Member actor, Member member) {
        return mvc.delete()
                .uri("/api/organizations/current/members/{userId}", member.userId())
                .with(actor.accessToken())
                .exchange();
    }

    private MvcTestResult leave(Member member) {
        return mvc.post()
                .uri("/api/organizations/current/leave")
                .with(member.accessToken())
                .exchange();
    }

    private static <T> T asMember(Member member, java.util.function.Supplier<T> work) {
        var accessToken = Jwt.withTokenValue("token")
                .header("alg", "none")
                .subject(member.userId().toString())
                .claim("org", member.organizationId().toString())
                .build();
        SecurityContextHolder.getContext().setAuthentication(new JwtAuthenticationToken(accessToken));
        try {
            return work.get();
        } finally {
            SecurityContextHolder.clearContext();
        }
    }

    private static void asMember(Member member, Runnable work) {
        asMember(member, () -> {
            work.run();
            return null;
        });
    }

    private static void awaitLatch(CountDownLatch latch) {
        try {
            assertThat(latch.await(10, TimeUnit.SECONDS)).isTrue();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    private String roleOf(Member member) {
        return superuser
                .sql("select role from memberships where user_id = ? and tenant_id = ?")
                .params(member.userId(), member.organizationId())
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

    private UUID organization() {
        return superuser
                .sql("insert into organizations (name, type) values ('Muster GmbH', 'COMPANY') returning id")
                .query(UUID.class)
                .single();
    }

    private Member member(UUID organizationId, Role role) {
        var email = "member-" + UUID.randomUUID() + "@example.com";
        var userId = superuser
                .sql("insert into users (email, password_hash) values (?, 'unused') returning id")
                .param(email)
                .query(UUID.class)
                .single();
        superuser
                .sql("insert into memberships (tenant_id, user_id, role) values (?, ?, ?)")
                .params(organizationId, userId, role.name())
                .update();
        return new Member(userId, email, organizationId);
    }

    private record Member(UUID userId, String email, UUID organizationId) {

        RequestPostProcessor accessToken() {
            return jwt().jwt(token -> token.subject(userId.toString())
                    .claim("sid", UUID.randomUUID().toString())
                    .claim("org", organizationId.toString()));
        }
    }
}
