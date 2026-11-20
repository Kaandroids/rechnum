package de.rechnum.analysis;

import java.util.List;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
class AnalysisConfiguration {

    // The steps follow with their own issues (#337 and after); until then a run is done at once.
    @Bean
    AnalysisPipeline analysisPipeline() {
        return new AnalysisPipeline(List.of());
    }
}
