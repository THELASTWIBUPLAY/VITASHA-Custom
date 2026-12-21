cmake_minimum_required(VERSION 3.20)
project(VITASHA_ASI LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

add_library(vitasha_core STATIC
  src/vitasha_core.cpp
)
target_include_directories(vitasha_core PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/include)

if(WIN32)
  # Produces VITASHA.asi (standard Windows DLL loaded by VODKA / larp ASI loader)
  add_library(VITASHA SHARED
    src/dllmain.cpp
  )
  target_link_libraries(VITASHA PRIVATE vitasha_core)
  set_target_properties(VITASHA PROPERTIES
    PREFIX ""
    OUTPUT_NAME "VITASHA"
    SUFFIX ".asi"
  )
endif()

# Standalone host probe tool for testing first-run folder creation & VITASHA/<Decal> scanning
add_executable(vitasha_asi_probe
  src/probe_main.cpp
)
target_link_libraries(vitasha_asi_probe PRIVATE vitasha_core)
