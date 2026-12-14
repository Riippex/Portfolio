using System.Text.Json;

namespace Rafael.Portfolio.Modules.JobMatching.Domain;

public sealed record JobAnalysisRequest(string VacancyText, JsonElement? ModelConsent = null, string? TurnstileToken = null)
{
    public const int MinVacancyLength = 10;
    public const int MaxVacancyLength = 5000;
    public const int MaxRequirements = 10;
    public const string ModelNoticeVersion = "job-google-global-standard-v1";

    public bool AllowsModelProcessing() =>
        ModelConsent is { ValueKind: JsonValueKind.Object } choice
        && choice.EnumerateObject().Count() == 2
        && choice.TryGetProperty("accepted", out var accepted) && accepted.ValueKind == JsonValueKind.True
        && choice.TryGetProperty("noticeVersion", out var version) && version.ValueKind == JsonValueKind.String
        && version.ValueEquals(ModelNoticeVersion);

    public static bool IsValid(JobAnalysisRequest? request, out string? error)
    {
        if (request is null || string.IsNullOrWhiteSpace(request.VacancyText))
        {
            error = "Vacancy text is required and cannot be empty.";
            return false;
        }

        var trimmed = request.VacancyText.Trim();
        if (trimmed.Length < MinVacancyLength)
        {
            error = $"Vacancy text must contain at least {MinVacancyLength} characters.";
            return false;
        }

        if (trimmed.Length > MaxVacancyLength)
        {
            error = $"Vacancy text exceeds the maximum length of {MaxVacancyLength} characters.";
            return false;
        }

        error = null;
        return true;
    }
}
