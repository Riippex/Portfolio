using Rafael.Portfolio.Modules.JobMatching.Domain;

namespace Rafael.Portfolio.Modules.JobMatching.Application;

public interface IJobMatchingService
{
    JobAnalysisResponse Analyze(JobAnalysisRequest request);

    ValueTask<JobAnalysisResponse> AnalyzeWithModelAsync(JobAnalysisRequest request, CancellationToken cancellationToken);
}
