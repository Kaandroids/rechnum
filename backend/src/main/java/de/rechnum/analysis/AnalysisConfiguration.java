package de.rechnum.analysis;

import java.util.List;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
class AnalysisConfiguration {

    // The order of a run (ADR 0039). The steps after the file's inspection follow with their own issues.
    @Bean
    AnalysisPipeline analysisPipeline(FileInspection inspection) {
        return new AnalysisPipeline(List.of(inspection));
    }
}
