import type { OpenAPIV3 } from "openapi-types";
import { describe, it, expect } from "vitest";
import {
  detectRemovedEndpoints,
  detectRemovedResponseFields,
  detectResponseTypeChanges,
  detectNewRequiredRequestFields,
  detectRemovedResponseStatusCodes,
} from "../src/analyzer/diff.js";

const success = { responses: { "200": { description: "Success" } } };

function openApiSpec<Paths extends OpenAPIV3.PathsObject>(spec: {
  paths: Paths;
}) {
  return {
    openapi: "3.0.3",
    info: { title: "Test API", version: "1" },
    ...spec,
  };
}

function field(type: OpenAPIV3.NonArraySchemaObjectType) {
  return { type };
}

describe("OpenAPI Contract Diff Engine", () => {
  it("detects a removed endpoint", () => {
    const oldSpec = openApiSpec({
      paths: {
        "/users": {
          get: success,
          post: success,
        },
      },
    });

    const newSpec = openApiSpec({
      paths: {
        "/users": {
          get: success,
        },
      },
    });

    const result = detectRemovedEndpoints(oldSpec, newSpec);

    expect(result).toEqual(["POST /users"]);
  });

  it("returns no changes when endpoints are identical", () => {
    const spec = openApiSpec({
      paths: {
        "/users": {
          get: success,
        },
      },
    });

    expect(detectRemovedEndpoints(spec, spec)).toEqual([]);
  });

  it("does not flag newly added endpoints", () => {
    const oldSpec = openApiSpec({
      paths: {
        "/users": {
          get: success,
        },
      },
    });

    const newSpec = openApiSpec({
      paths: {
        "/users": {
          get: success,
          post: success,
        },
      },
    });

    expect(detectRemovedEndpoints(oldSpec, newSpec)).toEqual([]);
  });

  it("detects multiple removed endpoints", () => {
    const oldSpec = openApiSpec({
      paths: {
        "/users": {
          get: success,
          delete: success,
        },
        "/orders": {
          post: success,
        },
      },
    });

    const newSpec = openApiSpec({
      paths: {
        "/users": {
          get: success,
        },
      },
    });

    const result = detectRemovedEndpoints(oldSpec, newSpec);

    expect(result).toHaveLength(2);
    expect(result).toContain("DELETE /users");
    expect(result).toContain("POST /orders");
  });

  it("handles empty API specifications", () => {
    expect(
      detectRemovedEndpoints(
        openApiSpec({ paths: {} }),
        openApiSpec({ paths: {} }),
      ),
    ).toEqual([]);
  });

  it("detects all methods when a path is removed", () => {
    const oldSpec = openApiSpec({
      paths: {
        "/users": {
          get: success,
          post: success,
          delete: success,
        },
      },
    });

    const newSpec = openApiSpec({ paths: {} });

    const result = detectRemovedEndpoints(oldSpec, newSpec);

    expect(result).toHaveLength(3);
    expect(result).toContain("GET /users");
    expect(result).toContain("POST /users");
    expect(result).toContain("DELETE /users");
  });

  it("detects a removed response field", () => {
    const oldSpec = openApiSpec({
      paths: {
        "/users": {
          get: {
            responses: {
              "200": {
                description: "Success",
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      properties: {
                        id: { type: "integer" },
                        name: { type: "string" },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    const newSpec = structuredClone(oldSpec);
    delete (
      newSpec.paths["/users"].get.responses["200"].content["application/json"]
        .schema.properties as Record<string, unknown>
    ).name;

    const result = detectRemovedResponseFields(oldSpec, newSpec);

    expect(result).toEqual([
      {
        endpoint: "GET /users",
        statusCode: "200",
        mediaType: "application/json",
        field: "name",
      },
    ]);
  });

  it("does not flag newly added response fields", () => {
    const oldSpec = openApiSpec({
      paths: {
        "/users": {
          get: {
            responses: {
              "200": {
                description: "Success",
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      properties: {
                        id: { type: "integer" },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    const newSpec = structuredClone(oldSpec);
    Object.assign(
      newSpec.paths["/users"].get.responses["200"].content["application/json"]
        .schema.properties,
      { name: { type: "string" } },
    );

    expect(detectRemovedResponseFields(oldSpec, newSpec)).toEqual([]);
  });

  it("does not report fields from removed endpoints", () => {
    const oldSpec = openApiSpec({
      paths: {
        "/users": {
          get: {
            responses: {
              "200": {
                description: "Success",
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      properties: {
                        name: { type: "string" },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    expect(
      detectRemovedResponseFields(oldSpec, openApiSpec({ paths: {} })),
    ).toEqual([]);
  });

  it("detects a response field type change", () => {
    const oldSpec = openApiSpec({
      paths: {
        "/users": {
          get: {
            responses: {
              "200": {
                description: "Success",
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      properties: {
                        id: field("integer"),
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    const newSpec = structuredClone(oldSpec);

    newSpec.paths["/users"].get.responses["200"].content[
      "application/json"
    ].schema.properties.id.type = "string";

    const result = detectResponseTypeChanges(oldSpec, newSpec);

    expect(result).toEqual([
      {
        endpoint: "GET /users",
        statusCode: "200",
        mediaType: "application/json",
        field: "id",
        oldType: "integer",
        newType: "string",
      },
    ]);
  });

  it("does not flag unchanged response field types", () => {
    const spec = openApiSpec({
      paths: {
        "/users": {
          get: {
            responses: {
              "200": {
                description: "Success",
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      properties: {
                        id: { type: "integer" },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    expect(detectResponseTypeChanges(spec, spec)).toEqual([]);
  });

  it("does not report removed fields as type changes", () => {
    const oldSpec = openApiSpec({
      paths: {
        "/users": {
          get: {
            responses: {
              "200": {
                description: "Success",
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      properties: {
                        id: { type: "integer" },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    const newSpec = structuredClone(oldSpec);

    delete (
      newSpec.paths["/users"].get.responses["200"].content["application/json"]
        .schema.properties as Record<string, unknown>
    ).id;

    expect(detectResponseTypeChanges(oldSpec, newSpec)).toEqual([]);
  });

  it("detects multiple response field type changes", () => {
    const oldSpec = openApiSpec({
      paths: {
        "/users": {
          get: {
            responses: {
              "200": {
                description: "Success",
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      properties: {
                        id: field("integer"),
                        active: field("boolean"),
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    const newSpec = structuredClone(oldSpec);

    const properties =
      newSpec.paths["/users"].get.responses["200"].content["application/json"]
        .schema.properties;

    properties.id.type = "string";
    properties.active.type = "integer";

    const result = detectResponseTypeChanges(oldSpec, newSpec);

    expect(result).toHaveLength(2);
    expect(result.map((change) => change.field)).toEqual(["id", "active"]);
  });

  it("detects a newly required request field", () => {
    const oldSpec = openApiSpec({
      paths: {
        "/users": {
          post: {
            responses: success.responses,
            requestBody: {
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["name"],
                  },
                },
              },
            },
          },
        },
      },
    });

    const newSpec = structuredClone(oldSpec);
    newSpec.paths["/users"].post.requestBody.content[
      "application/json"
    ].schema.required.push("email");

    expect(detectNewRequiredRequestFields(oldSpec, newSpec)).toEqual([
      {
        endpoint: "POST /users",
        mediaType: "application/json",
        field: "email",
      },
    ]);
  });

  it("does not flag optional request fields", () => {
    const oldSpec = openApiSpec({
      paths: {
        "/users": {
          post: {
            responses: success.responses,
            requestBody: {
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["name"],
                    properties: {
                      name: { type: "string" },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    const newSpec = structuredClone(oldSpec);

    Object.assign(
      newSpec.paths["/users"].post.requestBody.content["application/json"]
        .schema.properties,
      { email: { type: "string" } },
    );

    expect(detectNewRequiredRequestFields(oldSpec, newSpec)).toEqual([]);
  });

  it("detects a removed response status code", () => {
    const oldSpec = openApiSpec({
      paths: {
        "/users": {
          get: {
            responses: {
              "200": { description: "Success" },
              "404": { description: "Not found" },
            },
          },
        },
      },
    });

    const newSpec = openApiSpec({
      paths: {
        "/users": {
          get: {
            responses: {
              "200": { description: "Success" },
            },
          },
        },
      },
    });

    expect(detectRemovedResponseStatusCodes(oldSpec, newSpec)).toEqual([
      {
        endpoint: "GET /users",
        statusCode: "404",
      },
    ]);
  });

  it("does not flag newly added response status codes", () => {
    const oldSpec = openApiSpec({
      paths: {
        "/users": {
          get: {
            responses: {
              "200": { description: "Success" },
            },
          },
        },
      },
    });

    const newSpec = openApiSpec({
      paths: {
        "/users": {
          get: {
            responses: {
              "200": { description: "Success" },
              "404": { description: "Not found" },
            },
          },
        },
      },
    });

    expect(detectRemovedResponseStatusCodes(oldSpec, newSpec)).toEqual([]);
  });

  it("does not double-report status codes from removed endpoints", () => {
    const oldSpec = openApiSpec({
      paths: {
        "/users": {
          get: {
            responses: {
              "200": { description: "Success" },
            },
          },
        },
      },
    });

    expect(
      detectRemovedResponseStatusCodes(oldSpec, openApiSpec({ paths: {} })),
    ).toEqual([]);
  });
});
