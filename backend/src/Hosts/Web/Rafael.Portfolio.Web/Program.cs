using Rafael.Portfolio.Modules.Assistant.Application;
using Rafael.Portfolio.Modules.Assistant.Application.Orchestration;
using Rafael.Portfolio.Modules.Assistant.Infrastructure;
using Rafael.Portfolio.Modules.Contact.Application;
using Rafael.Portfolio.Modules.Contact.Infrastructure;
using Rafael.Portfolio.Modules.JobMatching.Application;
using Rafael.Portfolio.Modules.JobMatching.Infrastructure;
using Rafael.Portfolio.Modules.Knowledge.Application;
using Rafael.Portfolio.Modules.Knowledge.Infrastructure;
using Rafael.Portfolio.Modules.Portfolio.Application;
using Rafael.Portfolio.Modules.Portfolio.Infrastructure;
using Rafael.Portfolio.Web.Adapters;
using Rafael.Portfolio.Web.Endpoints;
using Rafael.Portfolio.Web.Operations;
using Rafael.Portfolio.Web.Security;

if (args.Length > 0 && args[0] == "--model-control")
{
    Environment.ExitCode = await ModelControlOperator.FromEnvironmentAsync(args[1..]);
    return;
}

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddOpenApi();
builder.Services.ConfigureHttpJsonOptions(options =>
    options.SerializerOptions.Converters.Add(new AssistantModelConsentJsonConverter()));
builder.Services.AddSingleton<IPortfolioCatalog>(_ => EvidenceInventoryPortfolioCatalog.FromFile(
    builder.Configuration["EvidenceInventory:ManifestPath"]
    ?? EvidenceInventoryPortfolioCatalog.BundledManifestPath));
builder.Services.AddSingleton<IEvidenceSource>(_ => FileSystemEvidenceSource.FromManifestFile(
    builder.Configuration["EvidenceInventory:ManifestPath"]
    ?? FileSystemEvidenceSource.BundledManifestPath));
builder.Services.AddSingleton<IEvidenceRetriever>(sp =>
    new InMemoryLexicalEvidenceRetriever(sp.GetRequiredService<IEvidenceSource>()));
builder.Services.AddHttpClient();
builder.Services.AddSingleton<IAssistantSafetyEvaluator, AssistantSafetyEvaluator>();
builder.Services.AddSingleton<IAssistantRateLimiter>(_ => new InMemorySlidingWindowRateLimiter(
    limit: 5,
    window: TimeSpan.FromSeconds(60),
    teamLimit: 15,
    countryLimit: 100));
// The control ledger is the backend-owned Firestore adapter when configured, otherwise a ledger
// that denies all paid work. The in-memory implementation exists only in the test project.
builder.Services.AddSingleton<IModelControlLedger>(sp =>
    ModelControlComposition.CreateLedger(builder.Configuration, sp.GetRequiredService<TimeProvider>()));

// The stage is explicit (Portfolio:Stage) and validated at startup, never inferred.
var portfolioStage = PortfolioStages.Resolve(builder.Configuration, builder.Environment);
var turnstileSecret = builder.Configuration["Turnstile:SecretKey"];
var proxyIdentitySecret = builder.Configuration["AssistantSecurity:ProxyIdentitySecret"];
var turnstileBypassAllowed = builder.Environment.IsDevelopment() || builder.Environment.IsEnvironment("Test");

if (string.IsNullOrWhiteSpace(turnstileSecret) && !turnstileBypassAllowed)
{
    throw new InvalidOperationException(
        "Turnstile:SecretKey must be configured outside Development/Test environments. " +
        "Human verification fails closed rather than running unprotected.");
}

if (string.IsNullOrWhiteSpace(proxyIdentitySecret) && (!turnstileBypassAllowed || portfolioStage != PortfolioStage.Local))
{
    throw new InvalidOperationException(
        "AssistantSecurity:ProxyIdentitySecret must be configured outside Development/Test environments " +
        "and whenever Portfolio:Stage is dev or prod. " +
        "Per-visitor rate limiting requires the signed proxy identity boundary.");
}

builder.Services.AddSingleton<ITurnstileValidator>(sp =>
    string.IsNullOrWhiteSpace(turnstileSecret)
        ? new DisabledTurnstileValidator()
        : new CloudflareTurnstileValidator(
            sp.GetRequiredService<IHttpClientFactory>().CreateClient("turnstile"),
            turnstileSecret));
builder.Services.AddSingleton<IAssistantEvidenceAdapter, KnowledgeAssistantEvidenceAdapter>();
ModelProviderComposition.Register(builder.Services, builder.Configuration);
builder.Services.AddSingleton(sp => new MeteredModelCall(
    sp.GetRequiredService<IModelProvider>(),
    sp.GetRequiredService<IModelRequestTokenCounter>(),
    sp.GetRequiredService<IModelControlLedger>(),
    sp.GetRequiredService<TimeProvider>(),
    sp.GetRequiredService<ILogger<MeteredModelCall>>()));
builder.Services.AddSingleton<IAssistantTurnOrchestrator>(sp =>
    new AssistantTurnOrchestrator(sp.GetRequiredService<MeteredModelCall>()));
builder.Services.AddSingleton<IAssistantSynthesizer, DeterministicGroundedSynthesizer>();
builder.Services.AddSingleton<IAssistantService, AssistantService>();
builder.Services.AddSingleton<IJobMatchingEvidenceAdapter, KnowledgeJobMatchingEvidenceAdapter>();
builder.Services.AddSingleton<IJobDescriptionAnalyzer, DeterministicJobDescriptionAnalyzer>();
if (builder.Configuration["Assistant:Vertex:JobMatchingEnabled"] == "true" &&
    builder.Configuration["Assistant:Vertex:Location"] == "global")
{
    builder.Services.AddSingleton<IJobRequirementSelector, VertexJobRequirementSelector>();
}
builder.Services.AddSingleton<IJobMatchingService, JobMatchingService>();

var contactOptions = builder.Configuration.GetSection(ContactOptions.SectionName).Get<ContactOptions>() ?? new ContactOptions();
contactOptions.Validate();
contactOptions.ValidateStage(portfolioStage.ToString().ToLowerInvariant());
builder.Services.AddSingleton(contactOptions);

builder.Services.AddHttpClient("cloudflare-email")
    .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false });
builder.Logging.AddFilter("System.Net.Http.HttpClient.cloudflare-email", LogLevel.Warning);
builder.Services.AddSingleton<IContactRelay>(sp =>
    new CloudflareEmailRelay(
        sp.GetRequiredService<IHttpClientFactory>().CreateClient("cloudflare-email"),
        sp.GetRequiredService<ContactOptions>()));
builder.Services.AddSingleton<IContactRateLimiter>(_ => new InMemoryContactRateLimiter(3, TimeSpan.FromMinutes(10)));
builder.Services.AddSingleton<IContactService, ContactService>();

builder.Services.AddHealthChecks();

builder.Services.AddSingleton(TimeProvider.System);

var app = builder.Build();

// Private dev: every route except the exact /health needs a signed identity. No-op elsewhere.
app.UseMiddleware<PrivateDevAccessMiddleware>();

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
}

app.MapHealthChecks("/health");

await ModelControlComposition.PrepareClientIfRequestedAsync(app.Services, app.Configuration);
await ModelControlComposition.InitializeStoreIfRequestedAsync(app.Services, app.Configuration);

var v1 = app.MapGroup("/v1");
v1.MapPortfolioEndpoints();
v1.MapKnowledgeEndpoints();
v1.MapAssistantEndpoints();
v1.MapJobMatchingEndpoints();
v1.MapContactEndpoints();

app.Run();

public partial class Program;
