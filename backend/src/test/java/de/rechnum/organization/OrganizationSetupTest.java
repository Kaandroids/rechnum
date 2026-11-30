package de.rechnum.organization;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;

import com.jayway.jsonpath.JsonPath;
import de.rechnum.AuditTrail;
import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

/** Setting up an organization with what the analysis needs of it, in one request (ADR 0064, #515). */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class OrganizationSetupTest {

    private static final String WHOLE = """
            {"name": "Nordlicht Studio GmbH",
             "type": "COMPANY",
             "headOffice": {"street": "Lindenallee 4", "postcode": "50667", "city": "Köln"},
             "linesOfBusiness": [{"code": "MARKETING_AND_MEDIA"}, {"own": "Erklärvideos"}],
             "mainLineOfBusiness": 1,
             "taxIds": {"vatId": "de 123 456 788", "taxNumber": "214/5678/1234", "smallBusiness": true}}""";

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private JdbcClient jdbc;

    @Autowired
    private Superuser superuser;

    @Test
    void setsUpTheHeadOfficeTheLinesOfBusinessAndTheTaxIdsWithTheOrganization() {
        var user = createUser();

        var result = create(user, WHOLE);

        assertThat(result).hasStatus(HttpStatus.CREATED);
        var organization = idOf(result);
        assertThat(superuser.sql("""
                                select name || '|' || street || '|' || postcode || '|' || city || '|' || head_office
                                from organization_sites where tenant_id = ?""").param(organization).query(String.class).list())
                .containsExactly("Nordlicht Studio GmbH|Lindenallee 4|50667|Köln|true");
        assertThat(superuser.sql("""
                                select coalesce(code, '"' || own || '"') || case when main then '*' else '' end
                                from organization_lines_of_business where tenant_id = ? order by position""").param(organization).query(String.class).list())
                .containsExactly("MARKETING_AND_MEDIA", "\"Erklärvideos\"*");
        assertThat(superuser.sql("""
                                select vat_id || '|' || tax_number || '|' || small_business
                                from organization_tax_ids where tenant_id = ?""").param(organization).query(String.class).single())
                .isEqualTo("DE123456788|214/5678/1234|true");
        // Each part as its setting records it, by the owner: the audit log names the fields, the change log keeps
        // the values (ADR 0051).
        assertThat(AuditTrail.actions(superuser, organization))
                .containsExactlyInAnyOrder(
                        "organization.created",
                        "organization.site_added",
                        "organization.lines_of_business_changed",
                        "organization.tax_ids_changed");
        assertThat(superuser.sql("""
                                select distinct actor_role from audit_log
                                where tenant_id = ? and action <> 'organization.created'""").param(organization).query(String.class).list())
                .containsExactly("OWNER");
        assertThat(superuser
                        .sql("""
                                select count(*) from organization_setting_changes
                                where tenant_id = ? and changed_by = ?""")
                        .params(organization, user)
                        .query(Integer.class)
                        .single())
                .isGreaterThanOrEqualTo(10);
    }

    // One transaction: a part its setting refuses sets up nothing, the organization neither.
    @Test
    void aPartRefusedSetsUpNothing() {
        var user = createUser();

        for (var refused : new String[] {
            WHOLE.replace("de 123 456 788", "DE123456789"),
            WHOLE.replace("MARKETING_AND_MEDIA", "SPACE_TRAVEL"),
            WHOLE.replace("\"mainLineOfBusiness\": 1", "\"mainLineOfBusiness\": 5"),
            WHOLE.replace("\"50667\"", "\"5066\""),
            WHOLE.replace("\"Köln\"", "\" \""),
            // A line that is none, and a main line of business with no lines to be one of.
            WHOLE.replace("{\"code\": \"MARKETING_AND_MEDIA\"}", "null"),
            WHOLE.replace("\"mainLineOfBusiness\": 1", "\"mainLineOfBusiness\": -1")
        }) {
            assertThat(create(user, refused)).hasStatus(HttpStatus.BAD_REQUEST);
        }

        assertThat(superuser
                        .sql("select count(*) from memberships where user_id = ?")
                        .param(user)
                        .query(Integer.class)
                        .single())
                .isZero();
    }

    // Advisor and bookkeeping firms are shown in the setup, not open yet (ADR 0021, 0064).
    @Test
    void onlyACompanyCanBeSetUpForNow() {
        var user = createUser();

        assertThat(create(user, WHOLE.replace("\"COMPANY\"", "\"ADVISOR_FIRM\"")))
                .hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(create(user, WHOLE.replace("\"COMPANY\"", "\"BOOKKEEPING_FIRM\"")))
                .hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(create(user, WHOLE.replace("\"type\": \"COMPANY\",", ""))).hasStatus(HttpStatus.CREATED);
    }

    // The analysis tells invoices to the organization by its head office and proposes accounts by its lines of
    // business: an organization without either is not set up (ADR 0064, #516).
    @Test
    void theHeadOfficeAndALineOfBusinessAreRequired() {
        var user = createUser();

        for (var missing : new String[] {
            "{\"name\": \"Muster GmbH\"}",
            WHOLE.replaceFirst("\"headOffice\": \\{[^}]*},", ""),
            WHOLE.replace("[{\"code\": \"MARKETING_AND_MEDIA\"}, {\"own\": \"Erklärvideos\"}]", "[]")
                    .replace("\"mainLineOfBusiness\": 1,", ""),
            WHOLE.replace("[{\"code\": \"MARKETING_AND_MEDIA\"}, {\"own\": \"Erklärvideos\"}]", "null")
                    .replace("\"mainLineOfBusiness\": 1,", ""),
            // An entry that names none is no line of business.
            WHOLE.replace("[{\"code\": \"MARKETING_AND_MEDIA\"}, {\"own\": \"Erklärvideos\"}]", "[{}]")
                    .replace("\"mainLineOfBusiness\": 1,", "")
        }) {
            assertThat(create(user, missing)).hasStatus(HttpStatus.BAD_REQUEST);
        }

        assertThat(superuser
                        .sql("select count(*) from memberships where user_id = ?")
                        .param(user)
                        .query(Integer.class)
                        .single())
                .isZero();
    }

    private MvcTestResult create(UUID userId, String body) {
        return mvc.post()
                .uri("/api/organizations")
                .with(jwt().jwt(token -> token.subject(userId.toString())
                        .claim("sid", UUID.randomUUID().toString())))
                .contentType(MediaType.APPLICATION_JSON)
                .content(body)
                .exchange();
    }

    private static UUID idOf(MvcTestResult result) {
        try {
            return UUID.fromString(JsonPath.read(result.getResponse().getContentAsString(), "$.id"));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private UUID createUser() {
        return jdbc.sql("insert into users (email, password_hash) values (?, 'unused') returning id")
                .param("user-" + UUID.randomUUID() + "@example.com")
                .query(UUID.class)
                .single();
    }
}
