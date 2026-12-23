// The exportable settings main reads before any window exists: their localStorage key and
// the variable in .env that repeats the value. An import has to write both, or the app
// starts with one of them out of date.
const SETTING_ENV_VARS = {
  dictationKey: "DICTATION_KEY",
  meetingKey: "MEETING_KEY",
  voiceAgentKey: "VOICE_AGENT_KEY",
  translationKey: "TRANSLATION_KEY",
  activationMode: "ACTIVATION_MODE",
  floatingIconAutoHide: "FLOATING_ICON_AUTO_HIDE",
  startMinimized: "START_MINIMIZED",
  panelStartPosition: "PANEL_START_POSITION",
  uiLanguage: "UI_LANGUAGE",
  bedrockRegion: "BEDROCK_REGION",
  bedrockProfile: "BEDROCK_PROFILE",
  azureEndpoint: "AZURE_OPENAI_ENDPOINT",
  azureDeploymentName: "AZURE_OPENAI_DEPLOYMENT",
  azureApiVersion: "AZURE_OPENAI_API_VERSION",
  vertexProject: "VERTEX_PROJECT",
  vertexLocation: "VERTEX_LOCATION",
};

module.exports = { SETTING_ENV_VARS };
