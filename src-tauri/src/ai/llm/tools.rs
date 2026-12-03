//! Tool definitions and conversion onto the sampling wire shape.

use crate::sampling::ToolSpec;

use super::types::ToolDef;

impl ToolDef {
    /// Builds a definition from its three neutral parts; `input_schema` is a
    /// JSON Schema object written with `serde_json::json!`.
    pub fn new(
        name: impl Into<String>,
        description: impl Into<String>,
        input_schema: serde_json::Value,
    ) -> Self {
        Self {
            name: name.into(),
            description: description.into(),
            input_schema,
        }
    }
}

/// Maps a definition onto the sampling layer's wire shape; the schema passes
/// through untouched.
pub fn to_spec(def: &ToolDef) -> ToolSpec {
    ToolSpec {
        name: def.name.clone(),
        description: def.description.clone(),
        input_schema: def.input_schema.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tool_def_maps_onto_the_sampling_spec_untouched() {
        let schema = serde_json::json!({
            "type": "object",
            "properties": {
                "cycle_key": { "type": "string" }
            },
            "required": ["cycle_key"],
            "additionalProperties": false
        });
        let def = ToolDef::new(
            "get_cycle_context",
            "Read the cycle context",
            schema.clone(),
        );
        let spec = to_spec(&def);
        assert_eq!(spec.name, "get_cycle_context");
        assert_eq!(spec.description, "Read the cycle context");
        assert_eq!(spec.input_schema, schema, "the JSON Schema passes through");
    }
}
