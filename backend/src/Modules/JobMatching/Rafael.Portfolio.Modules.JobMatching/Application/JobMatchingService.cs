using Rafael.Portfolio.Modules.JobMatching.Domain;

namespace Rafael.Portfolio.Modules.JobMatching.Application;

public sealed class JobMatchingService : IJobMatchingService
{
    private readonly IJobMatchingEvidenceAdapter _evidenceAdapter;
    private readonly IJobDescriptionAnalyzer _analyzer;
    private readonly IJobRequirementSelector? _selector;

    public JobMatchingService(
        IJobMatchingEvidenceAdapter evidenceAdapter,
        IJobDescriptionAnalyzer analyzer,
        IJobRequirementSelector? selector = null)
    {
        _evidenceAdapter = evidenceAdapter ?? throw new ArgumentNullException(nameof(evidenceAdapter));
        _analyzer = analyzer ?? throw new ArgumentNullException(nameof(analyzer));
        _selector = selector;
    }

    public JobAnalysisResponse Analyze(JobAnalysisRequest request)
    {
        Validate(request);
        return _analyzer.Analyze(request, _evidenceAdapter);
    }

    public async ValueTask<JobAnalysisResponse> AnalyzeWithModelAsync(
        JobAnalysisRequest request, CancellationToken cancellationToken)
    {
        Validate(request);
        if (!request.AllowsModelProcessing()) return _analyzer.Analyze(request, _evidenceAdapter);
        if (_selector is not null)
        {
            var candidates = _analyzer.GetAdditionalRequirementCandidates(request);
            if (candidates.Count > 0)
            {
                var selected = await _selector.SelectAsync(candidates, cancellationToken);
                if (selected is { Count: > 0 and <= JobAnalysisRequest.MaxRequirements }
                    && selected.Distinct().Count() == selected.Count
                    && selected.All(index => index >= 0 && index < candidates.Count)
                    && !cancellationToken.IsCancellationRequested)
                {
                    var excerpts = selected.Order().Select(index => candidates[index]).ToArray();
                    return _analyzer.Analyze(request, _evidenceAdapter, excerpts) with { AnalysisMode = "google-assisted" };
                }
            }
        }

        return _analyzer.Analyze(request, _evidenceAdapter) with { AnalysisMode = "rules" };
    }

    private static void Validate(JobAnalysisRequest request)
    {
        if (!JobAnalysisRequest.IsValid(request, out var error))
        {
            throw new ArgumentException(error, nameof(request));
        }
    }
}
