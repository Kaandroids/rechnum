package de.rechnum.tenancy;

import javax.sql.DataSource;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
class TenancyConfiguration {

    // Wraps the pool itself, so JPA and plain JDBC get the settings alike.
    @Bean
    static BeanPostProcessor tenantDataSource() {
        return new BeanPostProcessor() {
            @Override
            public Object postProcessAfterInitialization(Object bean, String beanName) {
                return bean instanceof DataSource dataSource && !(bean instanceof TenantDataSource)
                        ? new TenantDataSource(dataSource)
                        : bean;
            }
        };
    }

}
