cmake_minimum_required(VERSION 3.16)
project(arvision LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

# header-only core: gesture/suit state machines (no OpenCV needed)
add_library(arvision_core INTERFACE)
target_include_directories(arvision_core
                           INTERFACE ${CMAKE_CURRENT_SOURCE_DIR}/include)

enable_testing()

# core tests build EVERYWHERE (even without OpenCV)
add_executable(arvision_core_tests tests/test_core.cpp)
target_link_libraries(arvision_core_tests PRIVATE arvision_core)
add_test(NAME core COMMAND arvision_core_tests)

# real-time app needs OpenCV (present on CI; optional locally)
find_package(OpenCV QUIET)
if(OpenCV_FOUND)
  message(STATUS "OpenCV ${OpenCV_VERSION} found — building ar_vision")
  add_executable(ar_vision src/main.cpp)
  target_link_libraries(ar_vision PRIVATE arvision_core ${OpenCV_LIBS})
  target_include_directories(ar_vision PRIVATE ${OpenCV_INCLUDE_DIRS})
  # synthetic end-to-end run (no camera, no display)
  add_test(NAME selftest COMMAND ar_vision --selftest --headless)
else()
  message(WARNING "OpenCV not found — building core tests only "
                  "(install libopencv-dev for the full app)")
endif()
