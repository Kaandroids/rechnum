package de.rechnum.organization;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;

import com.jayway.jsonpath.JsonPath;
import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

/** Reading an organization's audit log (ADR 0024). */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class AuditLogEndpointIntegrationTest {

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Test
    void listsTheEntriesNewestFirstWithWhoActedAndWhomItWasAbout() throws Exception {
        var organization = organization();
        var owner = member(organization, Role.OWNER, "Anna", "Neumann");
        var tobias = member(organization, Role.VIEWER, "Tobias", "Weber");
        changeRole(owner, tobias, Role.ACCOUNTANT);
        changeRole(owner, tobias, Role.ADMIN);

        var page = read(owner, "");

        assertThat(page).hasStatus(HttpStatus.OK);
        List<Map<String, Object>> entries = JsonPath.read(body(page), "$.entries");
        assertThat(entries).extracting(entry -> entry.get("position")).containsExactly(2, 1);
        var newest = entries.getFirst();
        assertThat(newest.get("action")).isEqualTo("member.role_changed");
        assertThat(newest.get("actorRole")).isEqualTo("OWNER");
        assertThat(newest.get("actor"))
                .isEqualTo(Map.of(
                        "userId",
                        owner.userId().toString(),
                        "email",
                        owner.email(),
                        "firstName",
                        "Anna",
                        "lastName",
                        "Neumann",
                        "deleted",
                        false));
        assertThat(((Map<?, ?>) newest.get("subject")).get("firstName")).isEqualTo("Tobias");
        assertThat(newest.get("oldValue")).isEqualTo(Map.of("role", "ACCOUNTANT"));
        assertThat(newest.get("newValue")).isEqualTo(Map.of("role", "ADMIN"));
        assertThat((String) newest.get("hash")).hasSize(64);
        assertThat((Object) JsonPath.read(body(page), "$.next")).isNull();
    }

    @Test
    void readsOnePageAfterTheOther() throws Exception {
        var organization = organization();
        var owner = member(organization, Role.OWNER, null, null);
        var tobias = member(organization, Role.VIEWER, null, null);
        changeRole(owner, tobias, Role.ACCOUNTANT);
        changeRole(owner, tobias, Role.ADMIN);
        changeRole(owner, tobias, Role.VIEWER);

        var first = read(owner, "?size=2");
        List<Integer> firstPositions = JsonPath.read(body(first), "$.entries[*].position");
        Integer next = JsonPath.read(body(first), "$.next");
        var second = read(owner, "?size=2&before=" + next);
        List<Integer> secondPositions = JsonPath.read(body(second), "$.entries[*].position");

        assertThat(firstPositions).containsExactly(3, 2);
        assertThat(next).isEqualTo(2);
        assertThat(secondPositions).containsExactly(1);
        assertThat((Object) JsonPath.read(body(second), "$.next")).isNull();
    }

    @Test
    void filtersByAreaActorAndPeriod() throws Exception {
        var organization = organization();
        var owner = member(organization, Role.OWNER, null, null);
        var admin = member(organization, Role.ADMIN, null, null);
        var tobias = member(organization, Role.VIEWER, null, null);
        changeRole(owner, tobias, Role.ACCOUNTANT);
        changeRole(admin, tobias, Role.VIEWER);
        invite(owner, "new-" + UUID.randomUUID() + "@example.com");

        assertThat(actions(read(owner, "?area=member"))).containsExactly("member.role_changed", "member.role_changed");
        assertThat(actions(read(owner, "?area=invitation"))).containsExactly("invitation.created");
        assertThat(actions(read(owner, "?actor=" + admin.userId()))).containsExactly("member.role_changed");
        assertThat(actions(read(owner, "?until=2000-01-01T00:00:00Z"))).isEmpty();
        assertThat(actions(read(owner, "?from=2000-01-01T00:00:00Z"))).hasSize(3);
    }

    // A tab of the page can show several areas at once, such as the members and their invitations.
    @Test
    void filtersBySeveralAreasAtOnce() throws Exception {
        var organization = organization();
        var owner = member(organization, Role.OWNER, null, null);
        var tobias = member(organization, Role.VIEWER, null, null);
        changeRole(owner, tobias, Role.ACCOUNTANT);
        invite(owner, "new-" + UUID.randomUUID() + "@example.com");
        assertThat(export(owner, "?area=organization")).hasStatus(HttpStatus.OK);

        assertThat(actions(read(owner, "?area=member,invitation")))
                .containsExactly("invitation.created", "member.role_changed");
        assertThat(actions(read(owner, "?area=audit_log,member")))
                .containsExactly("audit_log.exported", "member.role_changed");
        assertThat(actions(read(owner, "?area=document,chart"))).isEmpty();
    }

    @Test
    void onlyOwnersAndAdminsReadTheLog() {
        var organization = organization();

        assertThat(read(member(organization, Role.ADMIN, null, null), "")).hasStatus(HttpStatus.OK);
        assertThat(read(member(organization, Role.ACCOUNTANT, null, null), "")).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(read(member(organization, Role.VIEWER, null, null), "")).hasStatus(HttpStatus.FORBIDDEN);
    }

    @Test
    void namesNoDeletedAccountWhereverItAppears() throws Exception {
        var organization = organization();
        var owner = member(organization, Role.OWNER, "Anna", "Neumann");
        var formerOwner = member(organization, Role.OWNER, "Jonas", "Berg");
        var tobias = member(organization, Role.VIEWER, "Tobias", "Weber");
        changeRole(formerOwner, tobias, Role.ACCOUNTANT);
        remove(owner, tobias);
        delete(formerOwner);
        delete(tobias);

        List<Map<String, Object>> entries = JsonPath.read(body(read(owner, "")), "$.entries");

        var deleted = Map.of("deleted", true);
        // Removed: about a deleted account. Changed: by one and about one.
        assertThat(entries.get(0).get("subject")).isEqualTo(withNulls(deleted));
        assertThat(entries.get(1).get("actor")).isEqualTo(withNulls(deleted));
        assertThat(entries.get(1).get("actorRole")).isEqualTo("OWNER");
        assertThat(entries.get(1).get("subject")).isEqualTo(withNulls(deleted));
        assertThat(entries).extracting(entry -> entry.get("targetId")).containsOnlyNulls();
        assertThat(body(read(owner, "")))
                .doesNotContain(
                        "Jonas",
                        "Tobias",
                        formerOwner.email(),
                        tobias.email(),
                        formerOwner.userId().toString(),
                        tobias.userId().toString());
        // Not even by its id may a deleted account be followed through the log.
        assertThat(actions(read(owner, "?actor=" + formerOwner.userId()))).isEmpty();
    }

    // A former member is shown as they were then: the log does not follow them to a later name or address.
    @Test
    void showsAFormerMemberAsTheyWereThen() throws Exception {
        var organization = organization();
        var owner = member(organization, Role.OWNER, null, null);
        var tobias = member(organization, Role.VIEWER, "Tobias", "Weber");
        remove(owner, tobias);
        superuser
                .sql("update users set email = ?, first_name = 'Tom', last_name = 'Klein' where id = ?")
                .params("later-" + UUID.randomUUID() + "@example.com", tobias.userId())
                .update();

        Map<String, Object> subject = JsonPath.read(body(read(owner, "")), "$.entries[0].subject");

        assertThat(subject)
                .containsEntry("userId", tobias.userId().toString())
                .containsEntry("email", tobias.email())
                .containsEntry("firstName", "Tobias")
                .containsEntry("lastName", "Weber");
    }

    @Test
    void refusesPagesTooLargeOrAreasThatAreNone() {
        var owner = member(organization(), Role.OWNER, null, null);

        assertThat(read(owner, "?size=101")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(read(owner, "?area=member%27--")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(read(owner, "?area=member,")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(read(owner, "?area=member,,invitation")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(read(owner, "?area=" + String.join(",", java.util.Collections.nCopies(10, "member"))))
                .hasStatus(HttpStatus.OK);
        assertThat(read(owner, "?area=" + String.join(",", java.util.Collections.nCopies(11, "member"))))
                .hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(export(owner, "?area=member,")).hasStatus(HttpStatus.BAD_REQUEST);
    }

    @Test
    void aCheckFindsNoBrokenEntryUpToTheNewest() throws Exception {
        var organization = organization();
        var owner = member(organization, Role.OWNER, null, null);
        var tobias = member(organization, Role.VIEWER, null, null);
        changeRole(owner, tobias, Role.ACCOUNTANT);
        changeRole(owner, tobias, Role.ADMIN);

        var check = check(owner);

        assertThat(check).hasStatus(HttpStatus.OK);
        assertThat((Integer) JsonPath.read(body(check), "$.checkedUpTo")).isEqualTo(2);
        assertThat((Object) JsonPath.read(body(check), "$.firstBroken")).isNull();
        assertThat(Instant.parse(JsonPath.read(body(check), "$.checkedAt")))
                .isCloseTo(Instant.now(), within(1, ChronoUnit.MINUTES));
    }

    @Test
    void aCheckOfAnEmptyLogHasNothingToCheck() throws Exception {
        var check = check(member(organization(), Role.OWNER, null, null));

        assertThat((Object) JsonPath.read(body(check), "$.checkedUpTo")).isNull();
    }

    @Test
    void aCheckNamesTheFirstChangedEntry() throws Exception {
        var organization = organization();
        var owner = member(organization, Role.OWNER, null, null);
        var tobias = member(organization, Role.VIEWER, null, null);
        changeRole(owner, tobias, Role.ACCOUNTANT);
        changeRole(owner, tobias, Role.ADMIN);
        changeRole(owner, tobias, Role.VIEWER);
        superuser.tamper(
                "update audit_log set new_value = '{\"role\": \"OWNER\"}' where tenant_id = ? and seq = 2",
                organization);

        var check = check(owner);
        assertThat((Integer) JsonPath.read(body(check), "$.firstBroken")).isEqualTo(2);
        assertThat((Integer) JsonPath.read(body(check), "$.checkedUpTo")).isEqualTo(3);
    }

    @Test
    void aCheckLooksOnlyAtTheCurrentOrganization() throws Exception {
        var organization = organization();
        var owner = member(organization, Role.OWNER, null, null);
        changeRole(owner, member(organization, Role.VIEWER, null, null), Role.ADMIN);
        var other = organization();
        var otherOwner = member(other, Role.OWNER, null, null);
        changeRole(otherOwner, member(other, Role.VIEWER, null, null), Role.ADMIN);
        superuser.tamper("update audit_log set new_value = '{}' where tenant_id = ?", other);

        assertThat((Object) JsonPath.read(body(check(owner)), "$.firstBroken")).isNull();
        assertThat((Integer) JsonPath.read(body(check(otherOwner)), "$.firstBroken"))
                .isEqualTo(1);
    }

    @Test
    void onlyOwnersAndAdminsCheckTheLog() {
        var organization = organization();

        assertThat(check(member(organization, Role.ADMIN, null, null))).hasStatus(HttpStatus.OK);
        assertThat(check(member(organization, Role.ACCOUNTANT, null, null))).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(check(member(organization, Role.VIEWER, null, null))).hasStatus(HttpStatus.FORBIDDEN);
    }

    // Each check recomputes every hash. One member cannot use up the checks of the others.
    @Test
    void eachMemberChecksALimitedNumberOfTimes() {
        var organization = organization();
        var owner = member(organization, Role.OWNER, null, null);
        for (var i = 0; i < 10; i++) {
            assertThat(check(owner)).hasStatus(HttpStatus.OK);
        }

        var refused = check(owner);

        assertThat(refused).hasStatus(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(refused).headers().containsHeader(HttpHeaders.RETRY_AFTER);
        assertThat(check(member(organization, Role.ADMIN, null, null))).hasStatus(HttpStatus.OK);
    }

    // An admin of several organizations has the checks of each.
    @Test
    void checksInOneOrganizationLeaveThoseInAnother() {
        var owner = member(organization(), Role.OWNER, null, null);
        var sameUserElsewhere = new Member(owner.userId(), owner.email(), organization());
        superuser
                .sql("insert into memberships (tenant_id, user_id, role) values (?, ?, 'OWNER')")
                .params(sameUserElsewhere.organizationId(), owner.userId())
                .update();
        for (var i = 0; i < 10; i++) {
            assertThat(check(owner)).hasStatus(HttpStatus.OK);
        }

        assertThat(check(sameUserElsewhere)).hasStatus(HttpStatus.OK);
    }

    // However many members it has, an organization's log is recomputed a bounded number of times.
    @Test
    void anOrganizationIsCheckedALimitedNumberOfTimes() {
        var organization = organization();
        for (var member = 0; member < 6; member++) {
            var admin = member(organization, Role.ADMIN, null, null);
            for (var i = 0; i < 10; i++) {
                assertThat(check(admin)).hasStatus(HttpStatus.OK);
            }
        }

        assertThat(check(member(organization, Role.OWNER, null, null))).hasStatus(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(check(member(organization(), Role.OWNER, null, null))).hasStatus(HttpStatus.OK);
    }

    // Each row carries every field its hash covers, written as the hash reads it, so it can be checked on its own.
    @Test
    void exportsEveryEntryOldestFirstSoThatEachCanBeCheckedAgain() throws Exception {
        var organization = organization();
        var owner = member(organization, Role.OWNER, "Anna \"A\", =1+1", null);
        var tobias = member(organization, Role.VIEWER, "Tobias", null);
        changeRole(owner, tobias, Role.ACCOUNTANT);
        changeRole(owner, tobias, Role.ADMIN);
        // Without a name, the name fields are left out of the hash rather than hashed as null (V11).
        changeRole(member(organization, Role.OWNER, null, null), tobias, Role.VIEWER);

        var export = export(owner, "");

        assertThat(export).hasStatus(HttpStatus.OK);
        assertThat(export.getResponse().getContentType()).isEqualTo("text/csv;charset=UTF-8");
        assertThat(export.getResponse().getHeader(HttpHeaders.CONTENT_DISPOSITION))
                .startsWith("attachment; filename=\"audit-log-")
                .endsWith("-up-to-3.csv\"");
        var rows = csv(export);
        assertThat(rows.getFirst())
                .startsWith("id", "tenant_id", "seq", "occurred_at")
                .endsWith("prev_hash", "hash");
        var entries = rows.subList(1, rows.size());
        assertThat(entries).extracting(row -> row.get(2)).containsExactly("1", "2", "3");
        assertThat(entries.get(0).get(14)).isEqualTo("Anna \"A\", =1+1");
        assertThat(entries.get(1).get(19)).isEqualTo(entries.get(0).get(20));
        for (var entry : entries) {
            assertThat(hashOf(rows.getFirst(), entry)).isEqualTo(entry.get(20));
        }
    }

    // The export is what a tax audit receives: the full copy, also of accounts deleted since (ADR 0024).
    @Test
    void exportsTheCopyOfDeletedAccounts() throws Exception {
        var organization = organization();
        var owner = member(organization, Role.OWNER, null, null);
        var formerOwner = member(organization, Role.OWNER, "Jonas", "Berg");
        changeRole(formerOwner, member(organization, Role.VIEWER, null, null), Role.ADMIN);
        delete(formerOwner);

        var entry = csv(export(owner, "")).get(1);

        assertThat(entry.get(4)).isEqualTo(formerOwner.userId().toString());
        assertThat(entry.subList(14, 16)).containsExactly("Jonas", "Berg");
        assertThat(entry.get(5)).isEqualTo(formerOwner.email());
    }

    @Test
    void exportsOnlyTheFilteredEntries() throws Exception {
        var organization = organization();
        var owner = member(organization, Role.OWNER, null, null);
        changeRole(owner, member(organization, Role.VIEWER, null, null), Role.ADMIN);
        invite(owner, "new-" + UUID.randomUUID() + "@example.com");

        var rows = csv(export(owner, "?area=invitation"));

        assertThat(rows.subList(1, rows.size())).extracting(row -> row.get(9)).containsExactly("invitation.created");
    }

    @Test
    void exportsTheEntriesOfSeveralAreasAndRecordsThemAsGiven() throws Exception {
        var organization = organization();
        var owner = member(organization, Role.OWNER, null, null);
        changeRole(owner, member(organization, Role.VIEWER, null, null), Role.ADMIN);
        invite(owner, "new-" + UUID.randomUUID() + "@example.com");
        assertThat(export(owner, "?area=organization")).hasStatus(HttpStatus.OK);

        var rows = csv(export(owner, "?area=invitation,member"));

        assertThat(rows.subList(1, rows.size()))
                .extracting(row -> row.get(9))
                .containsExactly("member.role_changed", "invitation.created");
        Map<String, Object> newest = JsonPath.read(body(read(owner, "")), "$.entries[0]");
        assertThat(((Map<?, ?>) newest.get("newValue")).get("area")).isEqualTo("invitation,member");
    }

    // Who exported which entries is itself recorded, before the file goes out (ADR 0028).
    @Test
    void anExportIsRecordedInTheLogItExports() throws Exception {
        var organization = organization();
        var owner = member(organization, Role.OWNER, null, null);
        changeRole(owner, member(organization, Role.VIEWER, null, null), Role.ADMIN);
        invite(owner, "new-" + UUID.randomUUID() + "@example.com");

        var exported = csv(export(owner, "?area=member&from=2000-01-01T00:00:00Z"));

        assertThat(exported).hasSize(2);
        Map<String, Object> newest = JsonPath.read(body(read(owner, "")), "$.entries[0]");
        assertThat(newest.get("action")).isEqualTo("audit_log.exported");
        assertThat(newest.get("actorRole")).isEqualTo("OWNER");
        assertThat(((Map<?, ?>) newest.get("actor")).get("userId"))
                .isEqualTo(owner.userId().toString());
        // The head is the log's, whatever the filter: the invitation is not exported but still the head.
        assertThat(newest.get("newValue"))
                .isEqualTo(Map.of(
                        "area",
                        "member",
                        "from",
                        "2000-01-01T00:00:00Z",
                        "entries",
                        1,
                        "head",
                        Map.of("position", 2, "hash", hashAt(organization, 2))));
        assertThat(csv(export(owner, "")).subList(1, 4))
                .extracting(row -> row.get(9))
                .containsExactly("member.role_changed", "invitation.created", "audit_log.exported");
    }

    @Test
    void onlyOwnersAndAdminsExportTheLog() throws Exception {
        var organization = organization();
        var owner = member(organization, Role.OWNER, null, null);

        assertThat(export(member(organization, Role.ADMIN, null, null), "")).hasStatus(HttpStatus.OK);
        assertThat(export(member(organization, Role.ACCOUNTANT, null, null), ""))
                .hasStatus(HttpStatus.FORBIDDEN);
        assertThat(export(member(organization, Role.VIEWER, null, null), "")).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(actions(read(owner, ""))).containsExactly("audit_log.exported");
    }

    @Test
    void eachMemberExportsALimitedNumberOfTimes() throws Exception {
        var organization = organization();
        var owner = member(organization, Role.OWNER, null, null);
        for (var i = 0; i < 10; i++) {
            assertThat(export(owner, "")).hasStatus(HttpStatus.OK);
        }

        var refused = export(owner, "");

        assertThat(refused).hasStatus(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(refused).headers().containsHeader(HttpHeaders.RETRY_AFTER);
        // Refused before anything was read: nothing to record.
        assertThat(actions(read(owner, "?size=100"))).hasSize(10);
        assertThat(check(owner)).hasStatus(HttpStatus.OK);
        assertThat(export(member(organization, Role.ADMIN, null, null), "")).hasStatus(HttpStatus.OK);
    }

    @Test
    void anOrganizationIsExportedALimitedNumberOfTimes() {
        var organization = organization();
        for (var member = 0; member < 6; member++) {
            var admin = member(organization, Role.ADMIN, null, null);
            for (var i = 0; i < 10; i++) {
                assertThat(export(admin, "")).hasStatus(HttpStatus.OK);
            }
        }

        assertThat(export(member(organization, Role.OWNER, null, null), "")).hasStatus(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(export(member(organization(), Role.OWNER, null, null), "")).hasStatus(HttpStatus.OK);
    }

    // Built in memory, so one export holds a bounded number of entries; the filter narrows it (ADR 0028).
    @Test
    void refusesAnExportOfMoreEntriesThanOneHolds() throws Exception {
        var organization = organization();
        var owner = member(organization, Role.OWNER, null, null);
        superuser
                .sql(
                        "insert into audit_log (tenant_id, action) select ?, 'member.joined' from generate_series(1, 100001)")
                .param(organization)
                .update();

        var refused = export(owner, "");

        assertThat(refused).hasStatus(HttpStatus.UNPROCESSABLE_CONTENT);
        assertThat((Integer) JsonPath.read(body(refused), "$.maxEntries")).isEqualTo(100_000);
        assertThat(export(owner, "?area=invitation")).hasStatus(HttpStatus.OK);
        assertThat(actions(read(owner, "?size=2"))).containsExactly("audit_log.exported", "member.joined");
    }

    private String hashAt(UUID organization, long position) {
        return superuser
                .sql("select hash from audit_log where tenant_id = ? and seq = ?")
                .params(organization, position)
                .query(String.class)
                .single();
    }

    private MvcTestResult export(Member member, String query) {
        return mvc.post()
                .uri("/api/organizations/current/audit-log/export" + query)
                .with(member.accessToken())
                .exchange();
    }

    // An auditor's check, written from ADR 0028 alone and without the database: the SHA-256 of the previous hash and
    // the JSON text PostgreSQL writes for the row's fields. The cells are taken as they are, so a value written in any
    // other form than the hash read it fails.
    private static String hashOf(List<String> header, List<String> row) throws Exception {
        var setOnly =
                Set.of("actor_first_name", "actor_last_name", "target_email", "target_first_name", "target_last_name");
        var members = new java.util.ArrayList<String[]>();
        for (var i = 0; i < header.indexOf("prev_hash"); i++) {
            var name = header.get(i);
            var cell = row.get(i);
            if (cell == null && setOnly.contains(name)) {
                continue;
            }
            String value;
            if (cell == null) {
                value = "null";
            } else if (name.equals("seq") || name.equals("old_value") || name.equals("new_value")) {
                value = cell;
            } else {
                value = jsonString(cell);
            }
            members.add(new String[] {name, value});
        }
        // jsonb keeps its keys ordered by length, then bytewise.
        members.sort(java.util.Comparator.<String[]>comparingInt(member -> member[0].length())
                .thenComparing(member -> member[0]));
        var text = new StringBuilder("{");
        for (var member : members) {
            if (text.length() > 1) {
                text.append(", ");
            }
            text.append(jsonString(member[0])).append(": ").append(member[1]);
        }
        text.append('}');
        var digest = java.security.MessageDigest.getInstance("SHA-256")
                .digest((row.get(header.indexOf("prev_hash")) + text)
                        .getBytes(java.nio.charset.StandardCharsets.UTF_8));
        return java.util.HexFormat.of().formatHex(digest);
    }

    private static String jsonString(String value) {
        var json = new StringBuilder("\"");
        for (var c : value.toCharArray()) {
            switch (c) {
                case '"' -> json.append("\\\"");
                case '\\' -> json.append("\\\\");
                case '\n' -> json.append("\\n");
                case '\r' -> json.append("\\r");
                case '\t' -> json.append("\\t");
                case '\b' -> json.append("\\b");
                case '\f' -> json.append("\\f");
                default -> json.append(c < 0x20 ? "\\u%04x".formatted((int) c) : String.valueOf(c));
            }
        }
        return json.append('"').toString();
    }

    // RFC 4180, as an audit tool reads it: an unquoted empty cell is a missing value, a quoted one an empty text.
    private static List<List<String>> csv(MvcTestResult result) throws Exception {
        var text = result.getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        var rows = new java.util.ArrayList<List<String>>();
        var row = new java.util.ArrayList<String>();
        var cell = new StringBuilder();
        var quoted = false;
        var wasQuoted = false;
        for (var i = 0; i < text.length(); i++) {
            var c = text.charAt(i);
            if (quoted) {
                if (c == '"' && i + 1 < text.length() && text.charAt(i + 1) == '"') {
                    cell.append('"');
                    i++;
                } else if (c == '"') {
                    quoted = false;
                } else {
                    cell.append(c);
                }
            } else if (c == '"') {
                quoted = true;
                wasQuoted = true;
            } else if (c == ',' || c == '\r') {
                row.add(cell.isEmpty() && !wasQuoted ? null : cell.toString());
                cell.setLength(0);
                wasQuoted = false;
                if (c == '\r') {
                    rows.add(row);
                    row = new java.util.ArrayList<>();
                    i++;
                }
            } else {
                cell.append(c);
            }
        }
        return rows;
    }

    private MvcTestResult check(Member member) {
        return mvc.get()
                .uri("/api/organizations/current/audit-log/check")
                .with(member.accessToken())
                .exchange();
    }

    private static Map<String, Object> withNulls(Map<String, Boolean> deleted) {
        var person = new java.util.HashMap<String, Object>();
        person.put("userId", null);
        person.put("email", null);
        person.put("firstName", null);
        person.put("lastName", null);
        person.putAll(deleted);
        return person;
    }

    private MvcTestResult read(Member member, String query) {
        return mvc.get()
                .uri("/api/organizations/current/audit-log" + query)
                .with(member.accessToken())
                .exchange();
    }

    private static List<String> actions(MvcTestResult page) throws Exception {
        return JsonPath.read(body(page), "$.entries[*].action");
    }

    private static String body(MvcTestResult result) throws Exception {
        return result.getResponse().getContentAsString();
    }

    private void changeRole(Member actor, Member member, Role role) {
        assertThat(mvc.put()
                        .uri("/api/organizations/current/members/{userId}/role", member.userId())
                        .with(actor.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"role": "%s"}""".formatted(role))
                        .exchange())
                .hasStatus(HttpStatus.OK);
    }

    private void remove(Member actor, Member member) {
        assertThat(mvc.delete()
                        .uri("/api/organizations/current/members/{userId}", member.userId())
                        .with(actor.accessToken())
                        .exchange())
                .hasStatus(HttpStatus.NO_CONTENT);
    }

    private void invite(Member actor, String email) {
        assertThat(mvc.post()
                        .uri("/api/organizations/current/invitations")
                        .with(actor.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email": "%s", "role": "VIEWER"}""".formatted(email))
                        .exchange())
                .hasStatus(HttpStatus.ACCEPTED);
    }

    // Stands in for erasing an account (ADR 0017), which removes it with its memberships.
    private void delete(Member member) {
        superuser
                .sql("delete from memberships where user_id = ?")
                .param(member.userId())
                .update();
        superuser.sql("delete from users where id = ?").param(member.userId()).update();
    }

    private UUID organization() {
        return superuser
                .sql("insert into organizations (name, type) values ('Muster GmbH', 'COMPANY') returning id")
                .query(UUID.class)
                .single();
    }

    private Member member(UUID organizationId, Role role, String firstName, String lastName) {
        var email = "member-" + UUID.randomUUID() + "@example.com";
        var userId = superuser
                .sql("insert into users (email, password_hash, first_name, last_name) values (?, 'unused', ?, ?)"
                        + " returning id")
                .params(email, firstName, lastName)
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
