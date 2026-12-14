namespace Rafael.Portfolio.Modules.JobMatching.Application;

/// <summary>Selects from whole vacancy excerpts. It cannot supply requirement text or evidence.</summary>
public interface IJobRequirementSelector
{
    ValueTask<IReadOnlyList<int>?> SelectAsync(IReadOnlyList<string> candidates, CancellationToken cancellationToken);
}
