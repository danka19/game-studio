    if args.game:
        import subprocess
        if args.force:
            parser.error("Use game-docs with an approved migration for existing games.")
        if args.dry_run:
            print("Game Studio preview", target, "AGENTS.md docs/README.md docs/shared/VISION.md")
            return 0
        cli = Path(__file__).resolve().parents[2] / "game-docs/scripts/docs.mjs"
        return subprocess.call(["node", str(cli), "check" if args.check else "init", str(target)])

