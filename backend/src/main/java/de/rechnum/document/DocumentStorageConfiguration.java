package de.rechnum.document;

import com.google.cloud.NoCredentials;
import com.google.cloud.storage.Storage;
import com.google.cloud.storage.StorageOptions;
import de.rechnum.RechnumProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
class DocumentStorageConfiguration {

    @Bean
    Storage documentStorage(RechnumProperties properties) {
        var emulator = properties.documents().storageHost();
        if (emulator == null) {
            // On Google Cloud the client signs in as the service account the backend runs as: no key in any
            // config file (ADR 0005).
            return StorageOptions.getDefaultInstance().getService();
        }
        return StorageOptions.newBuilder()
                .setHost(emulator.toString())
                .setProjectId("rechnum-local")
                .setCredentials(NoCredentials.getInstance())
                .build()
                .getService();
    }
}
