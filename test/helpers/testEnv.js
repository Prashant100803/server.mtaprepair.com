// Test bootstrap ensuring JWT_SECRET exists before app/service modules load during unit tests.
if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = 'test_jwt_secret_only_for_in_process_node_unit_tests_32chars';
}
