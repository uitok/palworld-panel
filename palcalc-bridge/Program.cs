using System.Collections.Concurrent;
using System.Diagnostics.CodeAnalysis;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Serialization;
using PalCalc.Model;
using PalCalc.Solver;
using PalCalc.Solver.PalReference;
using PalCalc.Solver.ResultPruning;

Logging.InitCommonFull();
var palDb = PalDB.LoadEmbedded();
_ = PalBreedingDB.LoadEmbedded(palDb);

var builder = WebApplication.CreateBuilder(args);
builder.Services.ConfigureHttpJsonOptions(options =>
{
    options.SerializerOptions.PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.SnakeCaseLower;
    options.SerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull;
    options.SerializerOptions.Converters.Add(new JsonStringEnumConverter());
});
builder.WebHost.UseUrls(Environment.GetEnvironmentVariable("PALCALC_BRIDGE_URLS") ?? "http://127.0.0.1:8091");

var app = builder.Build();
var internalToken = (Environment.GetEnvironmentVariable("PALPANEL_INTERNAL_TOKEN") ?? "").Trim();
if (!string.IsNullOrEmpty(internalToken))
{
    app.Use(async (context, next) =>
    {
        if (!string.Equals(context.Request.Path.Value, "/health", StringComparison.OrdinalIgnoreCase))
        {
            var provided = context.Request.Headers["X-PalPanel-Internal-Token"].FirstOrDefault();
            if (!InternalTokenAuth.IsAuthorized(internalToken, provided))
            {
                context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                await context.Response.WriteAsJsonAsync(new { code = "unauthorized", message = "missing or invalid internal token" });
                return;
            }
        }
        await next();
    });
}
var jobs = new JobBook(
    finishedRetention: TimeSpan.FromMinutes(Math.Clamp(IntEnv("PALCALC_BRIDGE_JOB_RETENTION_MINUTES", 30), 1, 24 * 60)),
    clock: () => DateTimeOffset.UtcNow
);
var gate = new SemaphoreSlim(Math.Max(1, IntEnv("PALCALC_BRIDGE_CONCURRENCY", 1)));

app.Lifetime.ApplicationStopping.Register(() => jobs.CancelAll());

app.MapGet("/health", () => Results.Ok(new
{
    status = "ok",
    upstream = "tylercamp/palcalc",
    upstream_version = "v1.17.6",
    upstream_commit = "8b7e2f779e47fddae16ddcb973e828ba20c02b80",
    database_version = palDb.Version,
}));

app.MapGet("/v1/catalog", () => Results.Ok(new CatalogResponse(
    palDb.Version,
    palDb.Pals.OrderBy(p => LocalizedName(p.Name, p.LocalizedNames)).Select(p => new PalCatalogItem(p.InternalName, LocalizedName(p.Name, p.LocalizedNames), p.Name)).ToList(),
    palDb.StandardPassiveSkills.OrderBy(p => LocalizedName(p.Name, p.LocalizedNames)).Select(p => new PassiveCatalogItem(p.InternalName, LocalizedName(p.Name, p.LocalizedNames), p.Name, p.SupportsSurgery, p.SurgeryCost)).ToList(),
    palDb.ActiveSkills.OrderBy(p => LocalizedName(p.Name, p.LocalizedNames)).Select(p => new SkillCatalogItem(p.InternalName, LocalizedName(p.Name, p.LocalizedNames), p.Name)).ToList()
)));

app.MapPost("/v1/jobs", (SolveRequest request) =>
{
    try
    {
        ValidateRequest(request, palDb);
    }
    catch (Exception ex)
    {
        return Results.BadRequest(new { code = "invalid_request", message = ex.Message });
    }

    var id = string.IsNullOrWhiteSpace(request.RequestId) ? Guid.NewGuid().ToString("N") : request.RequestId.Trim();
    if (jobs.TryGetValue(id, out var existing)) return Results.Ok(existing.Snapshot());

    var job = new SolverJob(id, request);
    if (!jobs.TryAdd(job))
    {
        job.Dispose();
        return Results.Conflict(new { code = "job_exists", message = "job id already exists" });
    }
    _ = RunJob(job, palDb, gate);
    return Results.Accepted($"/v1/jobs/{id}", job.Snapshot());
});

app.MapGet("/v1/jobs/{id}", (string id) =>
    jobs.TryGetValue(id, out var job) ? Results.Ok(job.Snapshot()) : Results.NotFound(new { code = "job_not_found" }));

app.MapGet("/v1/jobs/{id}/result", (string id) =>
{
    if (!jobs.TryGetValue(id, out var job)) return Results.NotFound(new { code = "job_not_found" });
    var snapshot = job.Snapshot();
    if (snapshot.Status != "completed") return Results.Conflict(new { code = "job_not_completed", status = snapshot.Status });
    return Results.Ok(job.Result);
});

app.MapPost("/v1/jobs/{id}/pause", (string id) =>
{
    if (!jobs.TryGetValue(id, out var job)) return Results.NotFound(new { code = "job_not_found" });
    return job.TryPause(out var snapshot)
        ? Results.Ok(snapshot)
        : Results.Conflict(new { code = "job_not_pausable", status = snapshot.Status });
});

app.MapPost("/v1/jobs/{id}/resume", (string id) =>
{
    if (!jobs.TryGetValue(id, out var job)) return Results.NotFound(new { code = "job_not_found" });
    return job.TryResume(out var snapshot)
        ? Results.Ok(snapshot)
        : Results.Conflict(new { code = "job_not_resumable", status = snapshot.Status });
});

app.MapDelete("/v1/jobs/{id}", (string id) =>
{
    if (!jobs.TryGetValue(id, out var job)) return Results.NotFound(new { code = "job_not_found" });
    // Canceling a finished job is a no-op so a retried DELETE never resurrects it as "canceling".
    job.TryCancel(out var snapshot);
    return Results.Accepted($"/v1/jobs/{id}", snapshot);
});

app.Run();

static async Task RunJob(SolverJob job, PalDB db, SemaphoreSlim gate)
{
    var entered = false;
    try
    {
        await gate.WaitAsync(job.Token);
        entered = true;
        if (!job.MarkStarted()) return;

        var request = job.Request;
        var ownedPals = request.OwnedPals.Select(input => ToPalInstance(input, db)).ToList();
        var settings = request.Settings ?? new SolverSettingsInput();
        var game = request.GameSettings ?? new GameSettingsInput();
        var solver = new BreedingSolver(new BreedingSolverSettings(
            db: db,
            gameSettings: new GameSettings
            {
                BreedingTime = TimeSpan.FromSeconds(Math.Max(0, game.BreedingTimeSeconds)),
                MassiveEggIncubationTime = TimeSpan.FromMinutes(Math.Max(0, game.MassiveEggIncubationMinutes)),
                MultipleBreedingFarms = game.MultipleBreedingFarms,
                MultipleIncubators = game.MultipleIncubators,
            },
            ownedPals: ownedPals,
            pruningBuilder: PruningRulesBuilder.Default,
            maxBreedingSteps: Math.Clamp(settings.MaxBreedingSteps, 1, 99),
            maxSolverIterations: Math.Clamp(settings.MaxSolverIterations, 1, 99),
            maxWildPals: Math.Clamp(settings.MaxWildPals, 0, SolverJob.MaxWildPalsLimit),
            allowedWildPals: SelectPals(db, settings.AllowedWildPals, settings.BannedWildPals),
            bannedBredPals: LookupPals(db, settings.BannedBredPals),
            maxInputIrrelevantPassives: Math.Clamp(settings.MaxInputIrrelevantPassives, 0, 4),
            maxBredIrrelevantPassives: Math.Clamp(settings.MaxBredIrrelevantPassives, 0, 4),
            maxEffort: TimeSpan.FromDays(3650),
            maxThreads: Math.Clamp(settings.MaxThreads, 0, Environment.ProcessorCount),
            maxSurgeryCost: Math.Max(0, settings.MaxGoldCost),
            allowedSurgeryPassives: SelectPassives(db, settings.AllowedSurgeryPassives, settings.BannedSurgeryPassives),
            useGenderReversers: settings.UseGenderReversers
        ));
        solver.SolverStateUpdateInterval = TimeSpan.FromMilliseconds(250);
        solver.SolverStateUpdated += state =>
        {
            job.ReportProgress(state.CurrentPhase.ToString().ToLowerInvariant(), state.CurrentStepIndex, state.TargetSteps, state.WorkProcessedCount, state.CurrentWorkSize);
        };

        job.Controller.CancellationToken = job.Token;
        var target = request.Target;
        var specifier = new PalSpecifier
        {
            Pal = FindPal(db, target.PalId),
            RequiredGender = ParseGender(target.Gender),
            RequiredPassives = LookupPassives(db, target.RequiredPassives),
            OptionalPassives = LookupPassives(db, target.OptionalPassives),
            IV_HP = Math.Clamp(target.IvHp, 0, 100),
            IV_Attack = Math.Clamp(target.IvAttack, 0, 100),
            IV_Defense = Math.Clamp(target.IvDefense, 0, 100),
        };

        // PalCalc performs a CPU-heavy synchronous search. Run it on a dedicated
        // thread so Kestrel's worker pool remains responsive to progress and
        // cancellation requests while a solve is active.
        var matches = await Task.Factory.StartNew(
            () => solver.SolveFor(specifier, job.Controller),
            job.Token,
            TaskCreationOptions.LongRunning,
            TaskScheduler.Default
        );
        var limit = Math.Clamp(request.ResultLimit, 1, 100);
        var result = new SolveResponse(
            request.SaveFingerprint,
            matches.OrderBy(m => m.BreedingEffort).Take(limit).Select(ToResult).ToList()
        );
        job.TryComplete(result);
    }
    catch (OperationCanceledException)
    {
        job.TryMarkCanceled("canceled", "solver job was canceled");
    }
    catch (Exception ex)
    {
        job.TryFail("solver_failed", ex.Message);
    }
    finally
    {
        if (entered) gate.Release();
    }
}

static SolveResult ToResult(IPalReference result) => new(
    result.Pal.InternalName,
    LocalizedName(result.Pal.Name, result.Pal.LocalizedNames),
    result.Pal.Name,
    result.Gender.ToString().ToLowerInvariant(),
    result.EffectivePassives.Select(p => LocalizedName(p.Name, p.LocalizedNames)).ToList(),
    result.EffectivePassives.Select(p => p.InternalName).ToList(),
    new IvRangeDto(ToIv(result.IVs.HP), ToIv(result.IVs.Attack), ToIv(result.IVs.Defense)),
    result.BreedingEffort.TotalSeconds,
    result.NumTotalBreedingSteps,
    result.NumTotalEggs,
    result.NumTotalWildPals,
    result.TotalCost,
    ToTree(result)
);

static TreeNodeDto ToTree(IPalReference value)
{
    var common = new TreeNodeDto
    {
        Type = value switch
        {
            OwnedPalReference => "owned",
            CompositeOwnedPalReference => "composite_owned",
            WildPalReference => "wild",
            BredPalReference => "bred",
            SurgeryTablePalReference => "surgery",
            _ => "unknown",
        },
        PalId = value.Pal.InternalName,
        PalName = LocalizedName(value.Pal.Name, value.Pal.LocalizedNames),
        RawPalName = value.Pal.Name,
        Gender = value.Gender.ToString().ToLowerInvariant(),
        Passives = value.EffectivePassives.Select(p => LocalizedName(p.Name, p.LocalizedNames)).ToList(),
        RawPassives = value.EffectivePassives.Select(p => p.InternalName).ToList(),
        Ivs = new IvRangeDto(ToIv(value.IVs.HP), ToIv(value.IVs.Attack), ToIv(value.IVs.Defense)),
        EffortSeconds = value.BreedingEffort.TotalSeconds,
        SelfEffortSeconds = value.SelfBreedingEffort.TotalSeconds,
        Cost = value.TotalCost,
    };

    switch (value)
    {
        case OwnedPalReference owned:
            common.InstanceId = owned.UnderlyingInstance.InstanceId;
            common.OwnerPlayerId = owned.UnderlyingInstance.OwnerPlayerId;
            common.ContainerId = owned.UnderlyingInstance.Location?.ContainerId;
            common.SlotIndex = owned.UnderlyingInstance.Location?.Index;
            common.LocationType = owned.UnderlyingInstance.Location?.Type.ToString().ToLowerInvariant();
            break;
        case CompositeOwnedPalReference composite:
            common.Children = [ToTree(composite.Male), ToTree(composite.Female)];
            break;
        case BredPalReference bred:
            common.Probability = bred.PassivesProbability * bred.IVsProbability;
            common.Eggs = bred.AvgRequiredBreedings;
            common.Children = [ToTree(bred.Parent1), ToTree(bred.Parent2)];
            break;
        case SurgeryTablePalReference surgery:
            common.Operations = surgery.Operations.Select(operation => operation.ToString() ?? "surgery").ToList();
            common.Children = [ToTree(surgery.Input)];
            break;
    }
    return common;
}

static IvValueDto ToIv(IV_Value value) => new(value.IsRelevant, value.Min, value.Max);

static string LocalizedName(string fallback, Dictionary<string, string>? localizedNames)
{
    if (localizedNames != null)
    {
        foreach (var locale in new[] { "zh-Hans", "zh-CN", "zh" })
        {
            if (localizedNames.TryGetValue(locale, out var value) && !string.IsNullOrWhiteSpace(value))
            {
                return value.Trim();
            }
        }
    }
    return fallback;
}

static PalInstance ToPalInstance(OwnedPalInput input, PalDB db) => new()
{
    InstanceId = input.InstanceId,
    NickName = input.Nickname,
    Level = Math.Max(1, input.Level),
    OwnerPlayerId = input.OwnerPlayerId,
    Pal = FindPal(db, input.PalId),
    Gender = ParseGender(input.Gender),
    PassiveSkills = LookupPassives(db, input.Passives),
    ActiveSkills = [],
    EquippedActiveSkills = [],
    Rank = Math.Clamp(input.Rank, 1, 5),
    IV_HP = Math.Clamp(input.IvHp, 0, 100),
    IV_Shot = Math.Clamp(input.IvAttack, 0, 100),
    IV_Defense = Math.Clamp(input.IvDefense, 0, 100),
    Location = new PalLocation
    {
        ContainerId = input.ContainerId,
        Index = Math.Max(0, input.SlotIndex),
        Type = ParseLocation(input.LocationType),
    },
};

static Pal FindPal(PalDB db, string id) => db.Pals.FirstOrDefault(p =>
    p.InternalName.Equals(id, StringComparison.OrdinalIgnoreCase) || p.Name.Equals(id, StringComparison.OrdinalIgnoreCase))
    ?? throw new ArgumentException($"unknown pal: {id}");

static List<Pal> LookupPals(PalDB db, IEnumerable<string>? values) => (values ?? []).Select(value => FindPal(db, value)).Distinct().ToList();
static List<PassiveSkill> LookupPassives(PalDB db, IEnumerable<string>? values) => (values ?? []).Select(value =>
    db.StandardPassiveSkills.FirstOrDefault(p => p.InternalName.Equals(value, StringComparison.OrdinalIgnoreCase) || p.Name.Equals(value, StringComparison.OrdinalIgnoreCase))
    ?? throw new ArgumentException($"unknown passive: {value}")).Distinct().ToList();

static List<Pal> SelectPals(PalDB db, List<string>? allowed, List<string>? banned)
{
    var source = allowed is { Count: > 0 } ? LookupPals(db, allowed) : db.Pals.ToList();
    return source.Except(LookupPals(db, banned)).ToList();
}

static List<PassiveSkill> SelectPassives(PalDB db, List<string>? allowed, List<string>? banned)
{
    var source = allowed is { Count: > 0 } ? LookupPassives(db, allowed) : db.SurgeryPassiveSkills.ToList();
    return source.Except(LookupPassives(db, banned)).ToList();
}

static PalGender ParseGender(string? value) => value?.Trim().ToLowerInvariant() switch
{
    "male" or "m" => PalGender.MALE,
    "female" or "f" => PalGender.FEMALE,
    "opposite_wildcard" => PalGender.OPPOSITE_WILDCARD,
    "none" => PalGender.NONE,
    _ => PalGender.WILDCARD,
};

static LocationType ParseLocation(string? value) => value?.Trim().ToLowerInvariant() switch
{
    "player_party" or "party" => LocationType.PlayerParty,
    "base" => LocationType.Base,
    "viewing_cage" => LocationType.ViewingCage,
    "custom" => LocationType.Custom,
    "dimensional_pal_storage" or "dimensional" => LocationType.DimensionalPalStorage,
    "global_pal_storage" or "global" => LocationType.GlobalPalStorage,
    _ => LocationType.Palbox,
};

static void ValidateRequest(SolveRequest request, PalDB db)
{
    if (request.Target == null) throw new ArgumentException("target is required");
    _ = FindPal(db, request.Target.PalId);
    _ = LookupPassives(db, request.Target.RequiredPassives);
    _ = LookupPassives(db, request.Target.OptionalPassives);
    if (request.OwnedPals == null) throw new ArgumentException("owned_pals is required");
    foreach (var pal in request.OwnedPals) _ = FindPal(db, pal.PalId);
    if (request.Settings is { } solverSettings)
    {
        if (solverSettings.MaxWildPals > SolverJob.MaxWildPalsLimit) throw new ArgumentException($"max_wild_pals must be at most {SolverJob.MaxWildPalsLimit}");
        if (solverSettings.MaxThreads < 0 || solverSettings.MaxThreads > Environment.ProcessorCount) throw new ArgumentException($"max_threads must be between 0 and {Environment.ProcessorCount}");
    }
}

static int IntEnv(string name, int fallback) => int.TryParse(Environment.GetEnvironmentVariable(name), out var value) ? value : fallback;

/// <summary>
/// Registry of solver jobs. Finished jobs are evicted after the configured retention window so the
/// process does not accumulate cancellation sources and result trees forever.
/// </summary>
public sealed class JobBook
{
    private readonly ConcurrentDictionary<string, SolverJob> jobs = new();

    public JobBook(TimeSpan finishedRetention, Func<DateTimeOffset>? clock = null)
    {
        FinishedRetention = finishedRetention;
        Clock = clock ?? (() => DateTimeOffset.UtcNow);
    }

    public TimeSpan FinishedRetention { get; }
    public Func<DateTimeOffset> Clock { get; }

    public bool TryGetValue(string id, [MaybeNullWhen(false)] out SolverJob job) => jobs.TryGetValue(id, out job);

    public bool TryAdd(SolverJob job)
    {
        _ = Sweep();
        return jobs.TryAdd(job.Id, job);
    }

    public int Count => jobs.Count;

    /// <summary>Removes finished jobs older than the retention window. Returns the number evicted.</summary>
    public int Sweep()
    {
        var cutoff = Clock() - FinishedRetention;
        var evicted = 0;
        foreach (var pair in jobs)
        {
            if (pair.Value.Snapshot().FinishedAt is { } finished && finished < cutoff && jobs.TryRemove(pair.Key, out var removed))
            {
                removed.Dispose();
                evicted++;
            }
        }
        return evicted;
    }

    public void CancelAll()
    {
        foreach (var job in jobs.Values) job.TryCancel(out _);
    }
}

public sealed class SolverJob : IDisposable
{
    public const int MaxWildPalsLimit = 20;

    private static readonly string[] TerminalStates = ["completed", "failed", "canceled"];
    private readonly object sync = new();
    private readonly SolverStateController controller = new();
    private SolveResponse? result;

    public SolverJob(string id, SolveRequest request)
    {
        Id = id;
        Request = request;
        Cancellation = new CancellationTokenSource(TimeSpan.FromMinutes(Math.Max(1, ReadTimeoutMinutes())));
        Token = Cancellation.Token;
        Cancellation.Token.Register(static state => ((SolverJob)state!).OnCanceled(), this);
    }

    public string Id { get; }
    public SolveRequest Request { get; }
    public string Status { get; private set; } = "queued";
    public string Phase { get; private set; } = "queued";
    public int Step { get; private set; }
    public int TargetSteps { get; private set; }
    public long WorkProcessed { get; private set; }
    public long WorkTotal { get; private set; }
    public string? ErrorCode { get; private set; }
    public string? Error { get; private set; }
    public DateTimeOffset CreatedAt { get; } = DateTimeOffset.UtcNow;
    public DateTimeOffset UpdatedAt { get; private set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? StartedAt { get; private set; }
    public DateTimeOffset? FinishedAt { get; private set; }
    public CancellationTokenSource Cancellation { get; }
    public CancellationToken Token { get; }
    public SolverStateController Controller => controller;
    public SolveResponse? Result => result;

    public JobSnapshot Snapshot()
    {
        lock (sync)
        {
            return new JobSnapshot(
                Id, Status, Phase, Step, TargetSteps, WorkProcessed, WorkTotal, ErrorCode, Error,
                CreatedAt, UpdatedAt, StartedAt, FinishedAt, result?.Results.Count ?? 0
            );
        }
    }

    public bool MarkStarted()
    {
        lock (sync)
        {
            if (IsTerminal(Status)) return false;
            Status = "running";
            StartedAt = UpdatedAt = DateTimeOffset.UtcNow;
            return true;
        }
    }

    public bool TryPause(out JobSnapshot snapshot)
    {
        lock (sync)
        {
            if (Status != "running")
            {
                snapshot = Snapshot();
                return false;
            }
            controller.Pause();
            Status = "paused";
            UpdatedAt = DateTimeOffset.UtcNow;
            snapshot = Snapshot();
            return true;
        }
    }

    public bool TryResume(out JobSnapshot snapshot)
    {
        lock (sync)
        {
            if (Status != "paused")
            {
                snapshot = Snapshot();
                return false;
            }
            controller.Resume();
            Status = "running";
            UpdatedAt = DateTimeOffset.UtcNow;
            snapshot = Snapshot();
            return true;
        }
    }

    public bool TryCancel(out JobSnapshot snapshot)
    {
        lock (sync)
        {
            if (IsTerminal(Status)) { snapshot = Snapshot(); return false; }
            if (Status == "queued")
            {
                // Finalized here because RunJob is still parked on the gate and has no completion path yet.
                // The token must still fire so that wait is released instead of occupying the gate later.
                Status = "canceled";
                ErrorCode = "canceled";
                Error = "solver job was canceled";
                FinishedAt = UpdatedAt = DateTimeOffset.UtcNow;
                snapshot = Snapshot();
            }
            else
            {
                // The solver polls IsPaused, so a paused job must be resumed before it can observe cancellation.
                controller.Resume();
                Status = "canceling";
                UpdatedAt = DateTimeOffset.UtcNow;
                snapshot = Snapshot();
            }
        }
        // Cancel() runs registered callbacks synchronously; keep it off the lock and the request thread.
        _ = Task.Run(() =>
        {
            try { Cancellation.Cancel(); } catch (ObjectDisposedException) { }
        });
        return true;
    }

    public bool TryComplete(SolveResponse completed)
    {
        lock (sync)
        {
            if (IsTerminal(Status)) return false;
            result = completed;
            Status = "completed";
            Phase = "finished";
            FinishedAt = UpdatedAt = DateTimeOffset.UtcNow;
            return true;
        }
    }

    public bool TryFail(string code, string message)
    {
        lock (sync)
        {
            if (IsTerminal(Status)) return false;
            Status = "failed";
            ErrorCode = code;
            Error = message;
            FinishedAt = UpdatedAt = DateTimeOffset.UtcNow;
            return true;
        }
    }

    public bool TryMarkCanceled(string code, string message)
    {
        lock (sync)
        {
            if (IsTerminal(Status)) return false;
            Status = "canceled";
            ErrorCode = code;
            Error = message;
            FinishedAt = UpdatedAt = DateTimeOffset.UtcNow;
            return true;
        }
    }

    public void ReportProgress(string phase, int step, int targetSteps, long workProcessed, long workTotal)
    {
        lock (sync)
        {
            if (IsTerminal(Status)) return;
            Phase = phase;
            Step = step;
            TargetSteps = targetSteps;
            WorkProcessed = workProcessed;
            WorkTotal = workTotal;
            UpdatedAt = DateTimeOffset.UtcNow;
        }
    }

    // The cancellation token fires on the cancelling thread; keep this lock-bound and non-blocking.
    private void OnCanceled() => TryMarkCanceled("canceled", "solver job was canceled");

    private static bool IsTerminal(string status) => TerminalStates.Contains(status);

    private static int ReadTimeoutMinutes() =>
        int.TryParse(Environment.GetEnvironmentVariable("PALCALC_BRIDGE_TIMEOUT_MINUTES"), out var value) ? value : 5;

    public void Dispose()
    {
        try { Cancellation.Cancel(); } catch (ObjectDisposedException) { }
        Cancellation.Dispose();
    }
}

record CatalogResponse(string Version, List<PalCatalogItem> Pals, List<PassiveCatalogItem> Passives, List<SkillCatalogItem> ActiveSkills);
public record JobSnapshot(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("status")] string Status,
    [property: JsonPropertyName("phase")] string Phase,
    [property: JsonPropertyName("step")] int Step,
    [property: JsonPropertyName("target_steps")] int TargetSteps,
    [property: JsonPropertyName("work_processed")] long WorkProcessed,
    [property: JsonPropertyName("work_total")] long WorkTotal,
    [property: JsonPropertyName("error_code")] string? ErrorCode,
    [property: JsonPropertyName("error")] string? Error,
    [property: JsonPropertyName("created_at")] DateTimeOffset CreatedAt,
    [property: JsonPropertyName("updated_at")] DateTimeOffset UpdatedAt,
    [property: JsonPropertyName("started_at")] DateTimeOffset? StartedAt,
    [property: JsonPropertyName("finished_at")] DateTimeOffset? FinishedAt,
    [property: JsonPropertyName("result_count")] int ResultCount
);
record PalCatalogItem(string Id, string Name, string RawName);
record PassiveCatalogItem(string Id, string Name, string RawName, bool SupportsSurgery, int SurgeryCost);
record SkillCatalogItem(string Id, string Name, string RawName);
public record SolveRequest(string? RequestId, string SaveFingerprint, List<OwnedPalInput> OwnedPals, TargetInput Target, SolverSettingsInput? Settings, GameSettingsInput? GameSettings, int ResultLimit = 20);
public record OwnedPalInput(string InstanceId, string PalId, string? Nickname, int Level, string OwnerPlayerId, string Gender, List<string> Passives, int Rank, int IvHp, int IvAttack, int IvDefense, string ContainerId, int SlotIndex, string LocationType);
public record TargetInput(string PalId, string? Gender, List<string>? RequiredPassives, List<string>? OptionalPassives, int IvHp, int IvAttack, int IvDefense);
public record SolverSettingsInput(
    int MaxBreedingSteps = 6, int MaxSolverIterations = 20, int MaxWildPals = 1,
    int MaxInputIrrelevantPassives = 2, int MaxBredIrrelevantPassives = 1, int MaxThreads = 0,
    int MaxGoldCost = 0, bool UseGenderReversers = false, List<string>? AllowedWildPals = null,
    List<string>? BannedWildPals = null, List<string>? BannedBredPals = null,
    List<string>? AllowedSurgeryPassives = null, List<string>? BannedSurgeryPassives = null);
public record GameSettingsInput(int BreedingTimeSeconds = 300, int MassiveEggIncubationMinutes = 120, bool MultipleBreedingFarms = true, bool MultipleIncubators = true);
public record SolveResponse(string SaveFingerprint, List<SolveResult> Results);
public record SolveResult(string PalId, string PalName, string RawPalName, string Gender, List<string> Passives, List<string> RawPassives, IvRangeDto Ivs, double EffortSeconds, int BreedingSteps, int Eggs, int WildPals, int GoldCost, TreeNodeDto Tree);
public record IvValueDto(bool Relevant, int Min, int Max);
public record IvRangeDto(IvValueDto Hp, IvValueDto Attack, IvValueDto Defense);

public sealed class TreeNodeDto
{
    public string Type { get; set; } = "unknown";
    public string PalId { get; set; } = "";
    public string PalName { get; set; } = "";
    public string RawPalName { get; set; } = "";
    public string Gender { get; set; } = "wildcard";
    public List<string> Passives { get; set; } = [];
    public List<string> RawPassives { get; set; } = [];
    public IvRangeDto? Ivs { get; set; }
    public double EffortSeconds { get; set; }
    public double SelfEffortSeconds { get; set; }
    public int Cost { get; set; }
    public float? Probability { get; set; }
    public int? Eggs { get; set; }
    public string? InstanceId { get; set; }
    public string? OwnerPlayerId { get; set; }
    public string? ContainerId { get; set; }
    public int? SlotIndex { get; set; }
    public string? LocationType { get; set; }
    public List<string>? Operations { get; set; }
    public List<TreeNodeDto>? Children { get; set; }
}

public static class InternalTokenAuth
{
    public static bool IsAuthorized(string? expectedToken, string? providedToken)
    {
        var expected = (expectedToken ?? "").Trim();
        if (string.IsNullOrEmpty(expected)) return true;
        var provided = (providedToken ?? "").Trim();
        if (string.IsNullOrEmpty(provided)) return false;
        var expectedBytes = Encoding.UTF8.GetBytes(expected);
        var providedBytes = Encoding.UTF8.GetBytes(provided);
        return expectedBytes.Length == providedBytes.Length
            && CryptographicOperations.FixedTimeEquals(expectedBytes, providedBytes);
    }
}
