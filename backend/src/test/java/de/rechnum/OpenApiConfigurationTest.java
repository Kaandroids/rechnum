package de.rechnum;

import static org.assertj.core.api.Assertions.assertThat;

import io.swagger.v3.oas.models.Components;
import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.media.ObjectSchema;
import io.swagger.v3.oas.models.media.Schema;
import io.swagger.v3.oas.models.media.StringSchema;
import java.util.Set;
import org.junit.jupiter.api.Test;

class OpenApiConfigurationTest {

    @Test
    void propertiesAreRequiredUnlessNullable() {
        var schema = new ObjectSchema()
                .addProperty("name", new StringSchema())
                .addProperty("nickname", new Schema<String>().types(Set.of("string", "null")));
        var openApi = new OpenAPI().components(new Components().addSchemas("Person", schema));

        new OpenApiConfiguration().propertiesAreRequiredUnlessNullable().customise(openApi);

        assertThat(schema.getRequired()).containsExactly("name");
    }
}
