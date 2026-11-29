---
name: graphify
description: "Use for any question about a codebase, its architecture, file relationships, or project content — especially when graphify-out/ exists, where the question should be treated as a graphify query first. Turns any input (code, docs, papers, images, videos) into a persistent knowledge graph with god nodes, community detection, and query/path/explain tools."
---

# /graphify

Turn any folder of files into a navigable knowledge graph with community detection, an honest audit trail, and three outputs: interactive HTML, GraphRAG-ready JSON, and a plain-language GRAPH_REPORT.md.

## Usage

```bash
/graphify                                             # full pipeline on current directory (HTML viz)
/graphify <path>                                      # full pipeline on specific path
/graphify <path> --mode deep                          # thorough extraction, richer INFERRED edges
/graphify <path> --update                             # incremental - re-extract only new/changed files
/graphify query "<question>"                          # BFS traversal - broad context
/graphify path "<NodeA>" "<NodeB>"                    # shortest path between two concepts
/graphify explain "<Node>"                            # plain-language explanation of a node
```

## How It Works in Agentic Coding
- Code parsing runs via Tree-sitter locally with 0 LLM token cost.
- Maps imports, call graphs, class hierarchies, and exports into `graphify-out/graph.json`.
- Eliminates blind grep loops across multi-hundred-kilobyte files.
